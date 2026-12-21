import { HttpError } from "./http.js";

export function documentPageProgress(pageCount: number, reachedPage: number, page: number) {
  if (!Number.isInteger(pageCount) || pageCount < 1 || !Number.isInteger(page) || page < 1 || page > pageCount) {
    throw new HttpError(400, "Invalid document or page");
  }
  if (page > reachedPage + 1) {
    throw new HttpError(400, "Pages must be viewed in order");
  }
  const reached = Math.max(reachedPage, page);
  return {
    lastPage: page,
    reachedPage: reached,
    percent: (reached / pageCount) * 100,
    completed: reached === pageCount
  };
}
