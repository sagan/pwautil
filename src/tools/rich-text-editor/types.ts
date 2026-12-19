import type { OutputBlockData, OutputData } from "@editorjs/editorjs";

export type { OutputBlockData, OutputData };

export type RichTextFormat = "markdown" | "html" | "docx" | "json";

export interface RichTextDocumentPayload {
  data: OutputData;
  textPreview?: string;
  blockCount?: number;
}

export interface ListItemNode {
  content: string;
  meta?: {
    checked?: boolean;
  };
  items?: ListItemNode[];
}

export interface EditorImageData {
  file?: {
    url: string;
  };
  url?: string;
  caption?: string;
  withBorder?: boolean;
  withBackground?: boolean;
  stretched?: boolean;
}
