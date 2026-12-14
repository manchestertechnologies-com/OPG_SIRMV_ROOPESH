import { qpConfig } from "../config";

/** Links inside the module, under the base path where <QPaperRoutes/> is mounted. */
export const paths = {
  home: () => `${qpConfig().basePath}`,
  newPaper: (step = 1) => `${qpConfig().basePath}/new${step > 1 ? `/${step}` : ""}`,
  paper: (id: string) => `${qpConfig().basePath}/paper/${id}`,
  subject: (id: string, si: number) => `${qpConfig().basePath}/paper/${id}/subject/${si}`,
  print: (id: string, view = "paper") => `${qpConfig().basePath}/print/${id}?view=${view}`,
  grand: () => `${qpConfig().basePath}/grand`,
  grandPaper: (n: number) => `${qpConfig().basePath}/grand/${n}`,
};
