/** What the gallery asks the shell to open. Shared by App.vue and GalleryView. */
export type GalleryOpenRequest =
  | { kind: "new"; folderId: string; title?: string; width: number; height: number }
  | { kind: "open"; docId: string };
