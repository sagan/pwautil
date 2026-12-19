declare module "@editorjs/raw" {
  import type { ToolConstructable } from "@editorjs/editorjs";
  const RawTool: ToolConstructable;
  export default RawTool;
}

declare module "@editorjs/marker" {
  import type { ToolConstructable } from "@editorjs/editorjs";
  const Marker: ToolConstructable;
  export default Marker;
}
