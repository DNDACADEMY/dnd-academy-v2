export function isPublicContentId(id: number) {
  return Number.isInteger(id) && id >= 0 && id <= 2147483647;
}
