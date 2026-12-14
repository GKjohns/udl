// Shared by the investigation screen and the server.

/** Remove remote images from assistant markdown (decision 11): a corpus could plant a tracking pixel. */
export function stripRemoteImages(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\(\s*<?(?:https?:)?\/\/[^)]*\)/gi, '[image removed: $1]')
    .replace(/<img\b[^>]*>/gi, '[image removed]')
}
