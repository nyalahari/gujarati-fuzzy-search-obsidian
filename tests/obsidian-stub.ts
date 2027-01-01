/**
 * Minimal runtime stub of the `obsidian` module, used only by the plugin
 * smoke test (esbuild alias in scripts/run-tests.mjs). The real Obsidian
 * app provides these classes at runtime; this stub implements just enough
 * surface for GujaratiSearchPlugin.onload + search to run in Node.
 * Typechecking still uses the real `obsidian` type package.
 */

export class TAbstractFile {
  path = "";
}

export class TFile extends TAbstractFile {
  extension = "md";
  stat = { mtime: 1, ctime: 1, size: 0 };
}

export class MarkdownView {
  editor = {
    setCursor: () => undefined,
    scrollIntoView: () => undefined,
  };
}

export class Notice {
  constructor(public message?: string) {
    void this.message;
  }
}

class Chainable {
  setLimits(): this { return this; }
  setValue(): this { return this; }
  setDynamicTooltip(): this { return this; }
  setPlaceholder(): this { return this; }
  setButtonText(): this { return this; }
  setCta(): this { return this; }
  setDisabled(): this { return this; }
  onChange(): this { return this; }
  onClick(): this { return this; }
}

export class Setting {
  setName(): this { return this; }
  setDesc(): this { return this; }
  addSlider(cb: (c: Chainable) => void): this { cb(new Chainable()); return this; }
  addToggle(cb: (c: Chainable) => void): this { cb(new Chainable()); return this; }
  addText(cb: (c: Chainable) => void): this { cb(new Chainable()); return this; }
  addTextArea(cb: (c: Chainable) => void): this { cb(new Chainable()); return this; }
  addButton(cb: (c: Chainable) => void): this { cb(new Chainable()); return this; }
}

export class PluginSettingTab {
  containerEl: unknown;
  constructor(public app: unknown, public plugin: unknown) {
    void this.app;
    void this.plugin;
  }
  display(): void { /* stub */ }
}

export class Modal {
  contentEl: unknown;
  constructor(public app: unknown) {
    void this.app;
  }
  open(): void { /* stub: tests do not open DOM UI in Node */ }
  close(): void { /* stub */ }
}

export class Plugin {
  app: unknown;
  manifest = { id: "gujarati-fuzzy-search", dir: ".obsidian/plugins/gujarati-fuzzy-search" };
  constructor(app?: unknown, manifest?: unknown) {
    this.app = app;
    if (manifest) this.manifest = manifest as typeof this.manifest;
  }
  async loadData(): Promise<unknown> { return null; }
  async saveData(): Promise<void> { /* stub */ }
  addSettingTab(): void { /* stub */ }
  addCommand(): void { /* stub */ }
  addRibbonIcon(): void { /* stub */ }
  addStatusBarItem(): { setText: (t: string) => void } {
    return { setText: () => undefined };
  }
  registerEvent(): void { /* stub */ }
}
