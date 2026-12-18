// The crop window (the Tardigrade "edit" window): choose a scanned page (image or PDF), drag a box, Convert
// reads it with the server's reader, the text can be fixed by hand, then one button sends it to the form:
// Question, Question & Options, Option, Solution, or the crop itself as a picture.
import Cropper from "cropperjs";
import "cropperjs/dist/cropper.css";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import type { OcrMode, OcrResult, Option } from "../api/types";
import { rich } from "../lib/rich";
import { useUi } from "./hooks";
import { Dialog, Html } from "./ui";

export type ScanTarget = "question" | "option" | "solution";

export type ScanResult =
  | { kind: "text"; text: string; images: string[] }
  | { kind: "question_options"; text: string; images: string[]; options: Option[] }
  | { kind: "image"; url: string };

const MODE: Record<ScanTarget, OcrMode> = { question: "question_options", option: "text", solution: "solution" };
const MAX_SIDE = 2400;

/** The crop as a data URL the API accepts (large crops scaled down; PNG, or JPEG if the PNG is very large). */
function cropDataUrl(cropper: Cropper | null): string | null {
  const c = cropper?.getCroppedCanvas({ maxWidth: MAX_SIDE, maxHeight: MAX_SIDE, fillColor: "#fff", imageSmoothingQuality: "high" });
  if (!c || c.width < 8 || c.height < 8) return null;
  const png = c.toDataURL("image/png");
  return png.length > 6_000_000 ? c.toDataURL("image/jpeg", 0.9) : png;
}

// The paper a teacher is cropping from stays open between fields: opening the window again for the next field
// (an option, the solution) shows the same file at the same page, so the PDF is chosen once.
let remembered: { file: File; page: number } | null = null;
type PdfDoc = Awaited<ReturnType<typeof import("pdfjs-dist")["getDocument"]>["promise"]>;
let openDoc: { file: File; doc: Promise<PdfDoc> } | null = null;

async function pdfDoc(file: File): Promise<PdfDoc> {
  if (openDoc?.file !== file) {
    const old = openDoc;
    openDoc = { file, doc: (async () => {
      const pdfjs = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    })() };
    void old?.doc.then((d) => d.destroy()).catch(() => undefined);
  }
  return openDoc.doc;
}

async function pdfPage(file: File, page: number): Promise<{ url: string; pages: number }> {
  const doc = await pdfDoc(file);
  const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
  const vp = p.getViewport({ scale: 2.2 }); // ~200 dpi: sharp enough for the reader, light enough for the page
  const canvas = document.createElement("canvas");
  canvas.width = vp.width;
  canvas.height = vp.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the PDF page.");
  await p.render({ canvasContext: ctx, viewport: vp }).promise;
  return { url: canvas.toDataURL("image/png"), pages: doc.numPages };
}

export function ScanDialog({ target, onClose, onResult }: { target: ScanTarget; onClose: () => void; onResult: (r: ScanResult) => void }) {
  const ui = useUi();
  const imgRef = useRef<HTMLImageElement>(null);
  const cropper = useRef<Cropper | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [src, setSrc] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [preview, setPreview] = useState("");
  const [text, setText] = useState("");
  const [result, setResult] = useState<OcrResult | null>(null);
  const [busy, setBusy] = useState<"" | "read" | "send" | "load">("");
  const [secs, setSecs] = useState(0);

  // a pasted screenshot works too (Ctrl+V)
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      const f = item?.getAsFile();
      if (f) void choose(f);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  });

  useEffect(() => {
    if (!src || !imgRef.current) return;
    cropper.current?.destroy();
    let t: number | undefined;
    cropper.current = new Cropper(imgRef.current, {
      viewMode: 1, autoCropArea: 0.45, background: false, zoomable: true,
      crop: () => { window.clearTimeout(t); t = window.setTimeout(() => setPreview(cropDataUrl(cropper.current) ?? ""), 150); },
    });
    return () => { window.clearTimeout(t); cropper.current?.destroy(); cropper.current = null; };
  }, [src]);

  useEffect(() => {
    if (busy !== "read") return;
    const t0 = Date.now();
    const iv = window.setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 500);
    return () => window.clearInterval(iv);
  }, [busy]);

  // reopen the paper the teacher was cropping from, at the same page
  useEffect(() => {
    if (remembered) void choose(remembered.file, remembered.page);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async (f: File, p = 1) => {
    remembered = { file: f, page: p };
    setFile(f);
    setPreview("");
    if (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")) {
      setBusy("load");
      try {
        const r = await pdfPage(f, p);
        setPage(Math.min(p, r.pages));
        remembered = { file: f, page: Math.min(p, r.pages) };
        setPages(r.pages);
        setSrc(r.url);
      } catch (e) { ui.toast(`The PDF could not be opened: ${(e as Error).message}`, "bad"); }
      setBusy("");
    } else {
      setPages(0);
      setSrc(URL.createObjectURL(f));
    }
  };

  const convert = async () => {
    const image = cropDataUrl(cropper.current);
    if (!image) return ui.toast("Choose a page and drag a box over the part you want.", "bad");
    setBusy("read");
    try {
      const r = await api.ocrRead(image, MODE[target]);
      setResult(r);
      setText(target === "solution" ? r.solution : target === "option" ? r.question : r.text);
    } catch (e) { ui.toast((e as Error).message, "bad"); }
    setBusy("");
  };

  /** Pictures that the (possibly edited) text still uses. */
  const imagesOf = (): string[] => (result ? (target === "solution" ? result.solutionImages : target === "option" ? result.questionImages : result.images) : []);

  const sendText = (kind: "text" | "question_options") => {
    if (!text.trim()) return ui.toast("Press Convert first, or type the text in the box.", "bad");
    if (kind === "question_options") {
      if (!result || result.options.length !== 4) return ui.toast("Four options (a)-(d) or (1)-(4) were not found. Use Question, or fix the text.", "bad");
      // the converted text was not edited: use the reader's own split, which keeps each option's pictures
      onResult({ kind: "question_options", text: result.question, images: result.questionImages,
        options: result.options.map((o) => ({ text: o.text, images: o.images ?? [] })) });
    } else onResult({ kind: "text", text: target === "question" && result && text === result.text ? result.question : text,
      images: target === "question" && result && text === result.text ? result.questionImages : imagesOf() });
    onClose();
  };

  const sendImage = async () => {
    const image = cropDataUrl(cropper.current);
    if (!image) return ui.toast("Drag a box over the drawing first.", "bad");
    setBusy("send");
    try {
      const { url } = await api.uploadImage(image);
      onResult({ kind: "image", url });
      onClose();
    } catch (e) { ui.toast((e as Error).message, "bad"); setBusy(""); }
  };

  const imgLabel = target === "question" ? "Question Image" : target === "option" ? "Option Image" : "Solution Image";
  return (
    <Dialog onClose={onClose} wide>
      <div className="qp-scan" data-testid="scan-dialog">
        <div className="qp-scan-stage">
          {src ? <img ref={imgRef} src={src} alt="Scanned page" /> : (
            <div className="qp-scan-hint">Choose a page image or PDF below, or paste a screenshot (Ctrl+V).<br />Then drag a box over the part you want.</div>
          )}
        </div>
        {pages > 1 && file && (
          <div className="qp-row qp-scan-pages">
            <button className="qp-btn qp-sm" disabled={page <= 1 || !!busy} onClick={() => void choose(file, page - 1)}>‹ Page</button>
            <span className="qp-small">Page {page} of {pages}</span>
            <button className="qp-btn qp-sm" disabled={page >= pages || !!busy} onClick={() => void choose(file, page + 1)}>Page ›</button>
          </div>
        )}
        {preview && <div className="qp-scan-preview"><img src={preview} alt="Crop preview" /></div>}
        <div className="qp-scan-bottom">
          <div className="qp-scan-box">
            <label className="qp-f">Converted Text
              <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder="The text read from your crop appears here. You can correct it." />
            </label>
            <div className="qp-f qp-tight-f">Select Image <span className="qp-req">*</span></div>
            <div className="qp-row">
              <label className="qp-file"><b>Choose File</b><span>{file?.name ?? "No file chosen"}</span>
                <input type="file" accept="image/*,application/pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ""; }} />
              </label>
              <button className="qp-btn qp-primary" data-testid="scan-convert" disabled={!src || !!busy} onClick={() => void convert()}>
                ⟳ {busy === "read" ? `Converting… ${secs}s` : "Convert"}
              </button>
            </div>
          </div>
          <div className="qp-scan-box qp-scan-render"><Html html={rich(text, imagesOf())} /></div>
        </div>
        <div className="qp-foot">
          <button className="qp-btn qp-grey" onClick={onClose}>Cancel</button>
          <span className="qp-sp" />
          <button className="qp-btn" disabled={!src || !!busy} onClick={() => void sendImage()}>{imgLabel}</button>
          {target === "question" && <>
            <button className="qp-btn qp-ok" disabled={!!busy} onClick={() => sendText("text")}>Question</button>
            <button className="qp-btn qp-primary" data-testid="scan-qo" disabled={!!busy} onClick={() => sendText("question_options")}>Question &amp; Options</button>
          </>}
          {target === "option" && <button className="qp-btn qp-primary" disabled={!!busy} onClick={() => sendText("text")}>Option</button>}
          {target === "solution" && <button className="qp-btn qp-primary" disabled={!!busy} onClick={() => sendText("text")}>Solution</button>}
        </div>
      </div>
    </Dialog>
  );
}
