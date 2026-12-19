import type { BlockTool, BlockToolConstructorOptions, PasteEvent } from "@editorjs/editorjs";
import type { EditorImageData } from "./types";

interface LocalImageConfig {
  selectFileLabel?: string;
  pasteUrlPlaceholder?: string;
  applyUrlLabel?: string;
  captionPlaceholder?: string;
  withBorderLabel?: string;
  stretchedLabel?: string;
  withBackgroundLabel?: string;
}

const IMAGE_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>`;
const BORDER_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>`;
const STRETCH_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 8l4 4-4 4M7 8l-4 4 4 4M3 12h18"/></svg>`;
const BG_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" fill="currentColor" fill-opacity="0.18"/></svg>`;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });
}

export class LocalImageTool implements BlockTool {
  private api: BlockToolConstructorOptions<EditorImageData, LocalImageConfig>["api"];
  private readOnly: boolean;
  private config: LocalImageConfig;
  private data: {
    file: { url: string };
    caption: string;
    withBorder: boolean;
    withBackground: boolean;
    stretched: boolean;
  };
  private wrapper: HTMLDivElement;

  static get toolbox() {
    return {
      title: "Image",
      icon: IMAGE_ICON,
    };
  }

  static get isReadOnlySupported(): boolean {
    return true;
  }

  static get pasteConfig() {
    return {
      tags: ["IMG"],
      files: {
        mimeTypes: ["image/*"],
      },
      patterns: {
        image: /^https?:\/\/\S+\.(?:gif|jpe?g|tiff|png|webp|svg|avif)(?:\?\S*)?$/i,
      },
    };
  }

  constructor({ data, api, config, readOnly }: BlockToolConstructorOptions<EditorImageData, LocalImageConfig>) {
    this.api = api;
    this.readOnly = Boolean(readOnly);
    this.config = config ?? {};
    const initialUrl = data?.file?.url || data?.url || "";
    this.data = {
      file: { url: initialUrl },
      caption: data?.caption ?? "",
      withBorder: Boolean(data?.withBorder),
      withBackground: Boolean(data?.withBackground),
      stretched: Boolean(data?.stretched),
    };
    this.wrapper = document.createElement("div");
    this.wrapper.className = "rte-image-block";
  }

  render(): HTMLElement {
    this.renderContent();
    return this.wrapper;
  }

  private renderContent() {
    this.wrapper.innerHTML = "";
    this.wrapper.classList.toggle("rte-image-block--bordered", this.data.withBorder);
    this.wrapper.classList.toggle("rte-image-block--background", this.data.withBackground);
    this.wrapper.classList.toggle("rte-image-block--stretched", this.data.stretched);

    const url = this.data.file.url;
    if (url) {
      const figure = document.createElement("div");
      figure.className = "rte-image-figure";

      const img = document.createElement("img");
      img.src = url;
      img.alt = this.data.caption || "";
      img.className = "rte-image-img";
      figure.appendChild(img);

      if (!this.readOnly) {
        const replaceBtn = document.createElement("button");
        replaceBtn.type = "button";
        replaceBtn.className = "rte-image-replace-btn";
        replaceBtn.textContent = this.config.selectFileLabel ?? "Replace";
        replaceBtn.addEventListener("click", () => {
          this.data.file.url = "";
          this.renderContent();
        });
        figure.appendChild(replaceBtn);
      }

      this.wrapper.appendChild(figure);

      const caption = document.createElement("div");
      caption.className = "rte-image-caption";
      caption.contentEditable = this.readOnly ? "false" : "true";
      caption.dataset.placeholder = this.config.captionPlaceholder ?? "Caption...";
      caption.innerHTML = this.data.caption;
      caption.addEventListener("input", () => {
        this.data.caption = caption.innerHTML;
      });
      this.wrapper.appendChild(caption);
      return;
    }

    if (this.readOnly) {
      return;
    }

    const uploader = document.createElement("div");
    uploader.className = "rte-image-uploader";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.style.display = "none";
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) {
        void this.loadFile(file);
      }
    });

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "rte-image-upload-btn";
    uploadBtn.innerHTML = `${IMAGE_ICON}<span>${this.config.selectFileLabel ?? "Select an Image"}</span>`;
    uploadBtn.addEventListener("click", () => fileInput.click());

    const urlRow = document.createElement("div");
    urlRow.className = "rte-image-url-row";

    const urlInput = document.createElement("input");
    urlInput.type = "url";
    urlInput.className = "rte-image-url-input";
    urlInput.placeholder = this.config.pasteUrlPlaceholder ?? "Or paste an image URL...";
    urlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const next = urlInput.value.trim();
        if (next) {
          this.setImageUrl(next);
        }
      }
    });

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "rte-image-apply-btn";
    applyBtn.textContent = this.config.applyUrlLabel ?? "Insert";
    applyBtn.addEventListener("click", () => {
      const next = urlInput.value.trim();
      if (next) {
        this.setImageUrl(next);
      }
    });

    urlRow.appendChild(urlInput);
    urlRow.appendChild(applyBtn);

    uploader.addEventListener("dragover", (e) => {
      e.preventDefault();
      uploader.classList.add("dragging");
    });
    uploader.addEventListener("dragleave", () => {
      uploader.classList.remove("dragging");
    });
    uploader.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      uploader.classList.remove("dragging");
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith("image/")) {
        void this.loadFile(file);
      }
    });

    uploader.appendChild(fileInput);
    uploader.appendChild(uploadBtn);
    uploader.appendChild(urlRow);
    this.wrapper.appendChild(uploader);
  }

  private async loadFile(file: File) {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (dataUrl) {
        this.setImageUrl(dataUrl);
      }
    } catch {
      // Ignore file read errors
    }
  }

  private setImageUrl(url: string) {
    this.data.file = { url };
    this.renderContent();
  }

  renderSettings() {
    return [
      {
        icon: BORDER_ICON,
        label: this.config.withBorderLabel ?? "Add border",
        isActive: this.data.withBorder,
        closeOnActivate: true,
        toggle: true,
        onActivate: () => {
          this.data.withBorder = !this.data.withBorder;
          this.wrapper.classList.toggle("rte-image-block--bordered", this.data.withBorder);
        },
      },
      {
        icon: STRETCH_ICON,
        label: this.config.stretchedLabel ?? "Stretch image",
        isActive: this.data.stretched,
        closeOnActivate: true,
        toggle: true,
        onActivate: () => {
          this.data.stretched = !this.data.stretched;
          this.wrapper.classList.toggle("rte-image-block--stretched", this.data.stretched);
          const idx = this.api.blocks.getCurrentBlockIndex();
          if (idx >= 0) {
            this.api.blocks.stretchBlock(idx, this.data.stretched);
          }
        },
      },
      {
        icon: BG_ICON,
        label: this.config.withBackgroundLabel ?? "With background",
        isActive: this.data.withBackground,
        closeOnActivate: true,
        toggle: true,
        onActivate: () => {
          this.data.withBackground = !this.data.withBackground;
          this.wrapper.classList.toggle("rte-image-block--background", this.data.withBackground);
        },
      },
    ];
  }

  onPaste(event: PasteEvent) {
    switch (event.type) {
      case "tag": {
        const img = (event.detail as { data: HTMLImageElement }).data;
        if (img?.src) {
          this.setImageUrl(img.src);
          if (img.alt && !this.data.caption) {
            this.data.caption = img.alt;
          }
        }
        break;
      }
      case "file": {
        const file = (event.detail as { file: File }).file;
        if (file) {
          void this.loadFile(file);
        }
        break;
      }
      case "pattern": {
        const url = (event.detail as { data: string }).data;
        if (url) {
          this.setImageUrl(url);
        }
        break;
      }
    }
  }

  save(): EditorImageData {
    return {
      file: {
        url: this.data.file.url,
      },
      caption: this.data.caption,
      withBorder: this.data.withBorder,
      withBackground: this.data.withBackground,
      stretched: this.data.stretched,
    };
  }

  validate(savedData: EditorImageData): boolean {
    return Boolean(savedData?.file?.url || savedData?.url);
  }
}
