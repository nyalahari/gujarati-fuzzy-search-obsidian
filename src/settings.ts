/**
 * Plugin settings + settings tab (spec §8.4, FR-13).
 * The tab talks to the plugin through {@link SettingsHost} so this module
 * never imports main.ts at runtime.
 */
import { PluginSettingTab, Setting, type App, type Plugin } from "obsidian";
import type { IndexStats } from "./index";
import { DEFAULT_SEARCH_SETTINGS } from "./search";

export interface GujaratiSearchSettings {
  maxVariants: number;
  maxWeightedDistance: number;
  maxResults: number;
  /** Default OFF (§3.7): show a neutral "similar spellings included" line. */
  showSimilarSpellingsNote: boolean;
  excludedFolders: string[];
  indexOnStartup: boolean;
  includeContent: boolean;
  includeHeadings: boolean;
  includeTags: boolean;
  includeFrontmatter: boolean;
  includeFileNames: boolean;
}

export const DEFAULT_SETTINGS: GujaratiSearchSettings = {
  maxVariants: DEFAULT_SEARCH_SETTINGS.maxVariants,
  maxWeightedDistance: DEFAULT_SEARCH_SETTINGS.maxWeightedDistance,
  maxResults: DEFAULT_SEARCH_SETTINGS.maxResults,
  showSimilarSpellingsNote: false,
  excludedFolders: [],
  indexOnStartup: true,
  includeContent: true,
  includeHeadings: true,
  includeTags: true,
  includeFrontmatter: true,
  includeFileNames: true,
};

/** Keys whose change requires re-indexing the vault. */
const SCOPE_KEYS: ReadonlySet<keyof GujaratiSearchSettings> = new Set([
  "excludedFolders",
  "includeContent",
  "includeHeadings",
  "includeTags",
  "includeFrontmatter",
  "includeFileNames",
]);

export interface SettingsHost {
  settings: GujaratiSearchSettings;
  updateSettings(patch: Partial<GujaratiSearchSettings>): Promise<void>;
  rebuildIndex(): Promise<IndexStats>;
  indexStats(): IndexStats;
  indexBuiltAt(): number | null;
}

export class GujaratiSearchSettingTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, host: SettingsHost) {
    // PluginSettingTab stores its plugin; our host *is* the plugin instance
    // (GujaratiSearchPlugin implements SettingsHost), passed structurally.
    super(app, host as unknown as Plugin);
    this.host = host;
  }

  private async apply(patch: Partial<GujaratiSearchSettings>): Promise<void> {
    await this.host.updateSettings(patch);
    if (Object.keys(patch).some((k) => SCOPE_KEYS.has(k as keyof GujaratiSearchSettings))) {
      this.host.rebuildIndex().then(() => this.display()).catch(() => undefined);
    }
  }

  display(): void {
    const { containerEl } = this;
    const s = this.host.settings;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Gujarati Fuzzy Search" });
    containerEl.createEl("p", {
      text: "Typo-tolerant Gujarati search, fully offline. Results only — spelling alternatives are searched silently and never shown.",
      cls: "gfs-settings-desc",
    });

    new Setting(containerEl)
      .setName("Maximum spelling variants")
      .setDesc("How many alternative spellings may be searched per word (default 3). Lower is stricter.")
      .addSlider((slider) =>
        slider.setLimits(0, 8, 1).setValue(s.maxVariants).setDynamicTooltip()
          .onChange((v) => void this.apply({ maxVariants: v })),
      );

    new Setting(containerEl)
      .setName("Maximum spelling distance")
      .setDesc("How different an alternative spelling may be (default 1.5). Lower is stricter.")
      .addSlider((slider) =>
        slider.setLimits(0.5, 2.5, 0.1).setValue(s.maxWeightedDistance).setDynamicTooltip()
          .onChange((v) => void this.apply({ maxWeightedDistance: Math.round(v * 10) / 10 })),
      );

    new Setting(containerEl)
      .setName("Maximum results")
      .setDesc("How many notes are shown (default 20).")
      .addSlider((slider) =>
        slider.setLimits(5, 100, 5).setValue(s.maxResults).setDynamicTooltip()
          .onChange((v) => void this.apply({ maxResults: v })),
      );

    new Setting(containerEl)
      .setName("Show “similar spellings included” note")
      .setDesc("Optional neutral line in the results. It never reveals any particular spelling. Off by default.")
      .addToggle((toggle) =>
        toggle.setValue(s.showSimilarSpellingsNote)
          .onChange((v) => void this.apply({ showSimilarSpellingsNote: v })),
      );

    new Setting(containerEl)
      .setName("Excluded folders")
      .setDesc("One folder per line, relative to the vault root (e.g. Archive). Notes there are not indexed.")
      .addTextArea((text) =>
        text.setPlaceholder("Archive\nTemplates")
          .setValue(s.excludedFolders.join("\n"))
          .onChange((v) =>
            void this.apply({
              excludedFolders: v.split("\n").map((l) => l.trim()).filter((l) => l.length > 0),
            }),
          ),
      );

    new Setting(containerEl)
      .setName("Build or update the index on startup")
      .setDesc("Keep the local index ready when Obsidian opens. The index is cached inside this plugin's folder.")
      .addToggle((toggle) =>
        toggle.setValue(s.indexOnStartup).onChange((v) => void this.apply({ indexOnStartup: v })),
      );

    containerEl.createEl("h3", { text: "What to index" });
    const toggles: Array<[keyof GujaratiSearchSettings, string, string]> = [
      ["includeContent", "Note text", "Words in the body of each note."],
      ["includeHeadings", "Headings", "Words in # headings."],
      ["includeTags", "Tags", "Words in #tags."],
      ["includeFrontmatter", "Frontmatter values", "Values in note properties (YAML)."],
      ["includeFileNames", "File names", "Words in note titles."],
    ];
    for (const [key, name, desc] of toggles) {
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addToggle((toggle) =>
          toggle.setValue(Boolean(s[key])).onChange((v) => void this.apply({ [key]: v })),
        );
    }

    containerEl.createEl("h3", { text: "Index" });
    const stats = this.host.indexStats();
    const builtAt = this.host.indexBuiltAt();
    const statsEl = containerEl.createEl("p", { cls: "gfs-settings-stats" });
    if (stats.notes === 0) {
      statsEl.setText("No index yet. Open the search once, or press Rebuild index below.");
    } else {
      statsEl.setText(
        `Indexed notes: ${stats.notes} · Words: ${stats.vocabulary} · ` +
          `Last built: ${builtAt ? new Date(builtAt).toLocaleString() : "—"}`,
      );
    }

    new Setting(containerEl)
      .setName("Rebuild index")
      .setDesc("Re-read every note in the vault. Takes a few seconds in large vaults. This also fixes most “no results” problems.")
      .addButton((button) =>
        button.setButtonText("Rebuild index").setCta()
          .onClick(() => {
            button.setDisabled(true);
            this.host.rebuildIndex()
              .then(() => this.display())
              .catch(() => this.display());
          }),
      );
  }
}
