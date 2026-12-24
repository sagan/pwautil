<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import {
    formatByteSize,
    generateDocId,
    getDocument,
    getLastOpenedDocId,
    getLatestDocument,
    listDocumentsByTool,
    saveDocument,
    setLastOpenedDocId,
    type StoredDocument,
  } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import RuleEditorForm from "./RuleEditorForm.svelte";
  import {
    deduplicateRuleList,
    detectRuleFormat,
    exportRules,
    extractPureDomain,
    getRuleFormatCompatibility,
    hasNonDnsOptions,
    parseRules,
    serializeRuleToUblock,
  } from "./engine";
  import {
    FORMAT_LIST,
    createBlankRuleSet,
    createDefaultCommentRule,
    createDefaultCosmeticRule,
    createDefaultDomainRule,
    createDefaultExportOptions,
    createRuleId,
    createStarterRuleSet,
    type DnsmasqStyle,
    type FilterRule,
    type HostsIpStyle,
    type RuleFormat,
    type RuleSetDocument,
    type SmartdnsStyle,
  } from "./types";

  const TOOL_ID = "adblock-rules" as const;
  const LS_LATEST_KEY = "pwautil:adblock-rules:latest";
  const RENDER_PAGE_SIZE = 200;

  type WorkspaceTab = "visual" | "export";
  type ListFilter = "all" | "network" | "domain" | "cosmetic" | "allow" | "comment" | "disabled";

  function normalizeDoc(raw: Partial<RuleSetDocument> | null | undefined): RuleSetDocument {
    const def = createBlankRuleSet(t("adblock.defaultName"));
    if (!raw || typeof raw !== "object") return def;
    return {
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : def.name,
      description: typeof raw.description === "string" ? raw.description : "",
      sourceFormat: isRuleFormat(raw.sourceFormat) ? raw.sourceFormat : "ublock",
      targetFormat: isRuleFormat(raw.targetFormat) ? raw.targetFormat : "ublock",
      exportOptions: {
        ...createDefaultExportOptions(),
        ...(raw.exportOptions && typeof raw.exportOptions === "object" ? raw.exportOptions : {}),
      },
      rules: Array.isArray(raw.rules) ? raw.rules : [],
    };
  }

  function isRuleFormat(val: unknown): val is RuleFormat {
    return val === "ublock" || val === "adguard" || val === "dnsmasq" || val === "smartdns" || val === "hosts";
  }

  function cloneRule(r: FilterRule): FilterRule {
    return JSON.parse(JSON.stringify(r)) as FilterRule;
  }

  let doc = $state<RuleSetDocument>(createStarterRuleSet(t("adblock.defaultName")));
  let activeDocId = $state<string | null>(null);
  let docCreatedAt = Date.now();
  let savedDocs = $state<StoredDocument<RuleSetDocument>[]>([]);

  let activeTab = $state<WorkspaceTab>("visual");
  let selectedRuleId = $state<string | null>(null);
  let searchQuery = $state("");
  let listFilter = $state<ListFilter>("all");
  let visibleLimit = $state(RENDER_PAGE_SIZE);
  let quickAddText = $state("");

  // Modals / Popovers
  let showImportModal = $state(false);
  let importText = $state("");
  let importFormat = $state<RuleFormat | "auto">("auto");
  let importMode = $state<"new" | "append" | "replace">("new");
  let importName = $state("");
  let showSavedMenu = $state(false);
  let showNewMenu = $state(false);
  let statusMessage = $state("");
  let saveState = $state<"idle" | "saving" | "saved">("idle");

  let fileInputEl = $state<HTMLInputElement | null>(null);

  let isDestroyed = false;
  let isInitialized = false;
  let hasUserEdited = false;
  let lastSavedSnapshot = "";
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  function showToast(msg: string) {
    statusMessage = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMessage = "";
    }, 3000);
  }

  let selectedRule = $derived.by(() => {
    if (!selectedRuleId) return null;
    return doc.rules.find((r) => r.id === selectedRuleId) ?? null;
  });

  let stats = $derived.by(() => {
    let total = 0;
    let network = 0;
    let pureDomain = 0;
    let cosmetic = 0;
    let exceptions = 0;
    let comments = 0;
    let disabled = 0;

    for (const r of doc.rules) {
      if (r.kind === "comment") {
        comments += 1;
        continue;
      }
      total += 1;
      if (!r.enabled) disabled += 1;
      if (r.kind === "network" && r.network) {
        network += 1;
        if (r.network.isException) exceptions += 1;
        if (extractPureDomain(r) && !hasNonDnsOptions(r.network.options)) {
          pureDomain += 1;
        }
      } else if (r.kind === "cosmetic" && r.cosmetic) {
        cosmetic += 1;
        if (r.cosmetic.isException) exceptions += 1;
      }
    }
    return { total, network, pureDomain, cosmetic, exceptions, comments, disabled };
  });

  let filteredRules = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return doc.rules.filter((r) => {
      if (listFilter === "network" && r.kind !== "network") return false;
      if (listFilter === "domain") {
        if (r.kind !== "network" || !r.network || !extractPureDomain(r) || hasNonDnsOptions(r.network.options)) {
          return false;
        }
      }
      if (listFilter === "cosmetic" && r.kind !== "cosmetic") return false;
      if (listFilter === "allow") {
        const isAllow =
          (r.kind === "network" && r.network?.isException) ||
          (r.kind === "cosmetic" && r.cosmetic?.isException);
        if (!isAllow) return false;
      }
      if (listFilter === "comment" && r.kind !== "comment") return false;
      if (listFilter === "disabled" && r.enabled) return false;

      if (q) {
        const text = serializeRuleToUblock(r).toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  });

  let visibleRules = $derived(filteredRules.slice(0, visibleLimit));

  let exportOutput = $derived(exportRules(doc.rules, doc.targetFormat, doc.exportOptions));

  let currentTargetMeta = $derived(
    FORMAT_LIST.find((f) => f.id === doc.targetFormat) ?? FORMAT_LIST[0],
  );

  // Reset pagination when search/filter changes
  $effect(() => {
    void searchQuery;
    void listFilter;
    visibleLimit = RENDER_PAGE_SIZE;
  });

  async function refreshSavedDocs() {
    savedDocs = await listDocumentsByTool<RuleSetDocument>(TOOL_ID);
  }

  function buildDocSnapshot(d: RuleSetDocument): string {
    return JSON.stringify(d);
  }

  async function persistDocument(id: string, snapshotDoc: RuleSetDocument, createdAt: number) {
    const now = Date.now();
    const plain: RuleSetDocument = JSON.parse(JSON.stringify(snapshotDoc));
    const jsonStr = JSON.stringify(plain);
    const size = new TextEncoder().encode(jsonStr).byteLength;

    const activeCount = plain.rules.filter((r) => r.kind !== "comment" && r.enabled).length;
    const previewLines = plain.rules
      .filter((r) => r.kind !== "comment")
      .slice(0, 4)
      .map((r) => serializeRuleToUblock(r))
      .join("\n");

    const fmtMeta = FORMAT_LIST.find((f) => f.id === plain.targetFormat) ?? FORMAT_LIST[0];

    saveState = "saving";
    try {
      await saveDocument<RuleSetDocument>({
        id,
        toolId: TOOL_ID,
        fileName: plain.name,
        createdAt,
        updatedAt: now,
        size,
        payload: plain,
      });

      await historyStore.upsert({
        id,
        toolId: TOOL_ID,
        timestamp: now,
        summary: `${plain.name} · ${activeCount} ${t("adblock.rulesUnit")}`,
        inputPreview: `${plain.name} (${fmtMeta.label}) · ${formatByteSize(size)}`,
        outputPreview: previewLines || t("adblock.emptyList"),
        params: { docId: id },
      });

      setLastOpenedDocId(TOOL_ID, id);

      // Mirror compact snapshot to localStorage when small enough (< 512 KB)
      try {
        if (size < 512 * 1024) {
          localStorage.setItem(
            LS_LATEST_KEY,
            JSON.stringify({ id, createdAt, updatedAt: now, doc: plain }),
          );
        }
      } catch {
        // ignore localStorage quota errors
      }

      if (!isDestroyed) {
        saveState = "saved";
        await refreshSavedDocs();
      }
    } catch {
      if (!isDestroyed) saveState = "idle";
    }
  }

  function scheduleSave(immediate = false) {
    if (!isInitialized) return;
    const snap = buildDocSnapshot(doc);
    if (!immediate && snap === lastSavedSnapshot) return;
    lastSavedSnapshot = snap;

    if (!activeDocId) {
      activeDocId = generateDocId(TOOL_ID);
      docCreatedAt = Date.now();
      router.replaceQuery({ docId: activeDocId });
    }

    const id = activeDocId;
    const createdAt = docCreatedAt;
    const currentDoc = doc;

    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }

    if (immediate) {
      void persistDocument(id, currentDoc, createdAt);
      return;
    }

    saveState = "saving";
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void persistDocument(id, currentDoc, createdAt);
    }, 450);
  }

  function flushSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (activeDocId) {
        void persistDocument(activeDocId, doc, docCreatedAt);
      }
    }
  }

  function markEdited() {
    hasUserEdited = true;
    scheduleSave(false);
  }

  function applyLoadedDoc(id: string | null, loaded: RuleSetDocument, createdAt?: number) {
    activeDocId = id;
    docCreatedAt = createdAt ?? Date.now();
    doc = loaded;
    selectedRuleId = loaded.rules.find((r) => r.kind !== "comment")?.id ?? loaded.rules[0]?.id ?? null;
    lastSavedSnapshot = buildDocSnapshot(loaded);
    saveState = id ? "saved" : "idle";
    if (id) {
      setLastOpenedDocId(TOOL_ID, id);
      router.replaceQuery({ docId: id });
    } else {
      router.replaceQuery({});
    }
  }

  async function initDocument() {
    const sp = router.getQueryParams();
    const queryDocId = sp.get("docId")?.trim() || "";

    try {
      if (queryDocId) {
        const stored = await getDocument<RuleSetDocument>(queryDocId);
        if (isDestroyed || hasUserEdited) return;
        if (stored && stored.toolId === TOOL_ID && stored.payload) {
          applyLoadedDoc(stored.id, normalizeDoc(stored.payload), stored.createdAt);
          return;
        }
      }

      const lastId = getLastOpenedDocId(TOOL_ID);
      if (lastId) {
        const stored = await getDocument<RuleSetDocument>(lastId);
        if (isDestroyed || hasUserEdited) return;
        if (stored && stored.toolId === TOOL_ID && stored.payload) {
          applyLoadedDoc(stored.id, normalizeDoc(stored.payload), stored.createdAt);
          return;
        }
      }

      const latest = await getLatestDocument<RuleSetDocument>(TOOL_ID);
      if (isDestroyed || hasUserEdited) return;
      if (latest && latest.payload) {
        applyLoadedDoc(latest.id, normalizeDoc(latest.payload), latest.createdAt);
        return;
      }

      // Fallback to localStorage mirror if IndexedDB was empty
      try {
        const rawLs = localStorage.getItem(LS_LATEST_KEY);
        if (rawLs) {
          const parsed = JSON.parse(rawLs) as { id?: string; createdAt?: number; doc?: RuleSetDocument };
          if (parsed && parsed.doc) {
            applyLoadedDoc(parsed.id ?? null, normalizeDoc(parsed.doc), parsed.createdAt);
            return;
          }
        }
      } catch {
        // ignore
      }

      // Fresh starter rule set
      const starter = createStarterRuleSet(t("adblock.defaultName"));
      applyLoadedDoc(null, starter);
    } finally {
      if (!isDestroyed) {
        isInitialized = true;
        await refreshSavedDocs();
      }
    }
  }

  onMount(() => {
    void initDocument();
  });

  onDestroy(() => {
    isDestroyed = true;
    flushSave();
    if (statusTimer) clearTimeout(statusTimer);
  });

  // Watch doc changes after init
  $effect(() => {
    const snap = buildDocSnapshot(doc);
    untrack(() => {
      if (!isInitialized) return;
      if (snap !== lastSavedSnapshot) {
        markEdited();
      }
    });
  });

  // Rule Set Actions
  function createNewRuleSet(mode: "blank" | "starter") {
    flushSave();
    showNewMenu = false;
    const baseName =
      mode === "blank"
        ? `${t("adblock.untitled")} ${savedDocs.length + 1}`
        : `${t("adblock.starterName")} ${savedDocs.length + 1}`;
    const nextDoc = mode === "blank" ? createBlankRuleSet(baseName) : createStarterRuleSet(baseName);
    const newId = generateDocId(TOOL_ID);
    activeDocId = newId;
    docCreatedAt = Date.now();
    doc = nextDoc;
    selectedRuleId = nextDoc.rules.find((r) => r.kind !== "comment")?.id ?? nextDoc.rules[0]?.id ?? null;
    lastSavedSnapshot = "";
    router.replaceQuery({ docId: newId });
    scheduleSave(true);
    showToast(t("adblock.createdRuleSet"));
  }

  async function openSavedDoc(id: string) {
    flushSave();
    showSavedMenu = false;
    const stored = await getDocument<RuleSetDocument>(id);
    if (stored && stored.payload) {
      applyLoadedDoc(stored.id, normalizeDoc(stored.payload), stored.createdAt);
    }
  }

  function triggerOpenFile() {
    fileInputEl?.click();
  }

  async function handleFileSelected(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    const text = await file.text();
    const detected = detectRuleFormat(text);
    const parsed = parseRules(text, detected);
    const cleanName = file.name.replace(/\.[^.]+$/, "") || file.name;

    flushSave();
    const newId = generateDocId(TOOL_ID);
    const nextDoc: RuleSetDocument = {
      name: cleanName,
      description: "",
      sourceFormat: detected,
      targetFormat: detected,
      exportOptions: createDefaultExportOptions(),
      rules: parsed,
    };
    activeDocId = newId;
    docCreatedAt = Date.now();
    doc = nextDoc;
    selectedRuleId = parsed.find((r) => r.kind !== "comment")?.id ?? parsed[0]?.id ?? null;
    lastSavedSnapshot = "";
    router.replaceQuery({ docId: newId });
    scheduleSave(true);
    showToast(t("adblock.importedCount", { count: String(parsed.length) }));
  }

  function openImportModal() {
    importText = "";
    importFormat = "auto";
    importMode = doc.rules.length === 0 ? "replace" : "new";
    importName = `${t("adblock.importedRuleSet")} ${savedDocs.length + 1}`;
    showImportModal = true;
  }

  function confirmImport() {
    const text = importText.trim();
    if (!text) return;

    const fmt = importFormat === "auto" ? detectRuleFormat(text) : importFormat;
    const parsed = parseRules(text, fmt);

    if (importMode === "new") {
      flushSave();
      const newId = generateDocId(TOOL_ID);
      const nextDoc: RuleSetDocument = {
        name: importName.trim() || t("adblock.importedRuleSet"),
        description: "",
        sourceFormat: fmt,
        targetFormat: fmt,
        exportOptions: createDefaultExportOptions(),
        rules: parsed,
      };
      activeDocId = newId;
      docCreatedAt = Date.now();
      doc = nextDoc;
      selectedRuleId = parsed.find((r) => r.kind !== "comment")?.id ?? parsed[0]?.id ?? null;
      lastSavedSnapshot = "";
      router.replaceQuery({ docId: newId });
      scheduleSave(true);
    } else if (importMode === "replace") {
      doc.sourceFormat = fmt;
      doc.rules = parsed;
      selectedRuleId = parsed.find((r) => r.kind !== "comment")?.id ?? parsed[0]?.id ?? null;
    } else {
      doc.rules = [...doc.rules, ...parsed];
      if (!selectedRuleId && parsed[0]) {
        selectedRuleId = parsed[0].id;
      }
    }

    showImportModal = false;
    showToast(t("adblock.importedCount", { count: String(parsed.length) }));
  }

  // Rule List Operations
  function handleQuickAdd() {
    const raw = quickAddText.trim();
    if (!raw) return;

    // If user typed a plain domain like "ads.example.com", create a domain rule directly
    let newRules: FilterRule[];
    if (
      !raw.includes(" ") &&
      !raw.includes("##") &&
      !raw.includes("#@#") &&
      !raw.startsWith("||") &&
      !raw.startsWith("@@") &&
      !raw.startsWith("|") &&
      !raw.startsWith("/") &&
      !raw.startsWith("!") &&
      !raw.startsWith("#") &&
      !raw.includes("$") &&
      !raw.includes("=") &&
      raw.includes(".")
    ) {
      newRules = [createDefaultDomainRule(raw.toLowerCase())];
    } else {
      const fmt = detectRuleFormat(raw);
      newRules = parseRules(raw, fmt);
    }

    if (newRules.length > 0) {
      doc.rules = [newRules[0], ...doc.rules];
      selectedRuleId = newRules[0].id;
      quickAddText = "";
    }
  }

  function addNewRule(kind: "domain" | "cosmetic" | "scriptlet" | "comment") {
    let rule: FilterRule;
    if (kind === "domain") {
      rule = createDefaultDomainRule("ads.example.com");
    } else if (kind === "cosmetic") {
      rule = createDefaultCosmeticRule("hide", "example.com");
    } else if (kind === "scriptlet") {
      rule = createDefaultCosmeticRule("scriptlet", "example.com");
    } else {
      rule = createDefaultCommentRule("Section comment");
    }
    doc.rules = [rule, ...doc.rules];
    selectedRuleId = rule.id;
    activeTab = "visual";
  }

  function updateRule(updated: FilterRule) {
    const idx = doc.rules.findIndex((r) => r.id === updated.id);
    if (idx === -1) return;
    doc.rules[idx] = updated;
  }

  function toggleRuleEnabled(id: string) {
    const idx = doc.rules.findIndex((r) => r.id === id);
    if (idx === -1) return;
    doc.rules[idx] = { ...doc.rules[idx], enabled: !doc.rules[idx].enabled };
  }

  function deleteRule(id: string) {
    const idx = doc.rules.findIndex((r) => r.id === id);
    if (idx === -1) return;
    doc.rules = doc.rules.filter((r) => r.id !== id);
    if (selectedRuleId === id) {
      selectedRuleId = doc.rules[idx]?.id ?? doc.rules[idx - 1]?.id ?? null;
    }
  }

  function duplicateRule(id: string) {
    const idx = doc.rules.findIndex((r) => r.id === id);
    if (idx === -1) return;
    const copy = cloneRule(doc.rules[idx]);
    copy.id = createRuleId();
    const next = [...doc.rules];
    next.splice(idx + 1, 0, copy);
    doc.rules = next;
    selectedRuleId = copy.id;
  }

  function handleDeduplicate() {
    const { rules, removed } = deduplicateRuleList(doc.rules);
    if (removed > 0) {
      doc.rules = rules;
      if (selectedRuleId && !rules.some((r) => r.id === selectedRuleId)) {
        selectedRuleId = rules[0]?.id ?? null;
      }
      showToast(t("adblock.dedupedCount", { count: String(removed) }));
    } else {
      showToast(t("adblock.noDuplicates"));
    }
  }

  function downloadExportFile() {
    const content = exportOutput.text;
    const safeName = (doc.name || "adblock-rules").replace(/[\\/:*?"<>|]+/g, "-").trim();
    const ext = currentTargetMeta.defaultExt;
    const fileName =
      doc.targetFormat === "hosts"
        ? `${safeName}-hosts.txt`
        : `${safeName}-${doc.targetFormat}.${ext}`;

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function getRuleBadge(rule: FilterRule): { label: string; cls: string } {
    if (rule.kind === "comment") return { label: "!", cls: "badge-muted" };
    if (rule.kind === "raw") return { label: "RAW", cls: "badge-muted" };
    if (rule.kind === "cosmetic" && rule.cosmetic) {
      if (rule.cosmetic.cosmeticKind === "scriptlet") {
        return { label: rule.cosmetic.isException ? "#@#+JS" : "+JS", cls: "badge-warning" };
      }
      if (rule.cosmetic.cosmeticKind === "html") {
        return { label: rule.cosmetic.isException ? "#@#^" : "HTML", cls: "badge-warning" };
      }
      return { label: rule.cosmetic.isException ? "#@#" : "CSS", cls: "badge-primary" };
    }
    if (rule.kind === "network" && rule.network) {
      if (rule.network.isException) return { label: "ALLOW", cls: "badge-success" };
      if (extractPureDomain(rule) && !hasNonDnsOptions(rule.network.options)) {
        return { label: "DOMAIN", cls: "badge-danger" };
      }
      return { label: "NET", cls: "badge-danger" };
    }
    return { label: "RULE", cls: "badge-muted" };
  }

  function handleWindowClick() {
    showSavedMenu = false;
    showNewMenu = false;
  }
</script>

<svelte:window onclick={handleWindowClick} />

<input
  type="file"
  bind:this={fileInputEl}
  accept=".txt,.conf,.list,.rules,.hosts,text/plain,*/*"
  style="display: none"
  onchange={handleFileSelected}
/>

<div class="adblock-tool">
  <!-- Top Rule Set Bar -->
  <div class="panel top-bar">
    <div class="doc-title-row">
      <div class="title-input-wrap">
        <Icon name="shield" size={18} />
        <input
          type="text"
          class="doc-name-input"
          value={doc.name}
          placeholder={t("adblock.namePlaceholder")}
          oninput={(e) => (doc.name = e.currentTarget.value)}
        />
      </div>

      <div class="save-indicator">
        {#if saveState === "saving"}
          <span class="badge">{t("adblock.saving")}</span>
        {:else if saveState === "saved"}
          <span class="badge badge-success">
            <Icon name="check" size={12} />
            {t("adblock.autoSaved")}
          </span>
        {/if}
        {#if statusMessage}
          <span class="badge badge-primary">{statusMessage}</span>
        {/if}
      </div>

      <div class="top-actions">
        <!-- New Rule Set Menu -->
        <div class="dropdown-wrap">
          <button
            type="button"
            class="btn btn-sm"
            onclick={(e) => {
              e.stopPropagation();
              showNewMenu = !showNewMenu;
              showSavedMenu = false;
            }}
          >
            <Icon name="file-plus" size={14} />
            <span>{t("adblock.newRuleSet")}</span>
          </button>
          {#if showNewMenu}
            <div
              class="dropdown-menu"
              role="menu"
              tabindex="-1"
              onclick={(e) => e.stopPropagation()}
              onkeydown={(e) => {
                if (e.key === "Escape") showNewMenu = false;
              }}
            >
              <button type="button" class="dropdown-item" onclick={() => createNewRuleSet("blank")}>
                {t("adblock.newBlank")}
              </button>
              <button type="button" class="dropdown-item" onclick={() => createNewRuleSet("starter")}>
                {t("adblock.newStarter")}
              </button>
            </div>
          {/if}
        </div>

        <button type="button" class="btn btn-sm" onclick={triggerOpenFile}>
          <Icon name="folder-open" size={14} />
          <span>{t("adblock.openFile")}</span>
        </button>

        <button type="button" class="btn btn-sm" onclick={openImportModal}>
          <Icon name="upload" size={14} />
          <span>{t("adblock.pasteImport")}</span>
        </button>

        <!-- Saved Rule Sets Switcher -->
        {#if savedDocs.length > 0}
          <div class="dropdown-wrap">
            <button
              type="button"
              class="btn btn-sm"
              onclick={(e) => {
                e.stopPropagation();
                showSavedMenu = !showSavedMenu;
                showNewMenu = false;
              }}
            >
              <Icon name="layers" size={14} />
              <span>{t("adblock.savedSets")} ({savedDocs.length})</span>
            </button>
            {#if showSavedMenu}
              <div
                class="dropdown-menu saved-menu"
                role="menu"
                tabindex="-1"
                onclick={(e) => e.stopPropagation()}
                onkeydown={(e) => {
                  if (e.key === "Escape") showSavedMenu = false;
                }}
              >
                {#each savedDocs as item}
                  <button
                    type="button"
                    class="dropdown-item"
                    class:is-active={item.id === activeDocId}
                    onclick={() => openSavedDoc(item.id)}
                  >
                    <span class="saved-name">{item.fileName}</span>
                    <span class="saved-meta">{formatByteSize(item.size)}</span>
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>

    <!-- Workspace Tabs + Summary Stats -->
    <div class="mode-row">
      <div class="segmented">
        <button
          type="button"
          class:active={activeTab === "visual"}
          onclick={() => (activeTab = "visual")}
        >
          {t("adblock.tab.visual")} ({stats.total})
        </button>
        <button
          type="button"
          class:active={activeTab === "export"}
          onclick={() => (activeTab = "export")}
        >
          {t("adblock.tab.export")}
        </button>
      </div>

      <div class="mini-stats">
        <span class="badge">{t("adblock.stat.total")}: {stats.total}</span>
        <span class="badge badge-danger">{t("adblock.stat.domain")}: {stats.pureDomain}</span>
        {#if stats.cosmetic > 0}
          <span class="badge badge-primary">{t("adblock.stat.cosmetic")}: {stats.cosmetic}</span>
        {/if}
        {#if stats.exceptions > 0}
          <span class="badge badge-success">{t("adblock.stat.allow")}: {stats.exceptions}</span>
        {/if}
      </div>
    </div>
  </div>

  {#if activeTab === "visual"}
    <div class="visual-layout">
      <!-- Left: Rule List -->
      <div class="panel list-panel">
        <!-- Quick Add -->
        <div class="quick-add-row">
          <input
            type="text"
            class="input mono"
            bind:value={quickAddText}
            placeholder={t("adblock.quickAddPlaceholder")}
            onkeydown={(e) => {
              if (e.key === "Enter") handleQuickAdd();
            }}
          />
          <button type="button" class="btn btn-primary btn-sm" onclick={handleQuickAdd}>
            <Icon name="plus" size={14} />
            <span>{t("adblock.add")}</span>
          </button>
        </div>

        <div class="quick-btns">
          <button type="button" class="btn btn-sm" onclick={() => addNewRule("domain")}>
            + {t("adblock.addDomain")}
          </button>
          <button type="button" class="btn btn-sm" onclick={() => addNewRule("cosmetic")}>
            + {t("adblock.addCosmetic")}
          </button>
          <button type="button" class="btn btn-sm" onclick={() => addNewRule("scriptlet")}>
            + {t("adblock.addScriptlet")}
          </button>
          <button type="button" class="btn btn-sm" onclick={() => addNewRule("comment")}>
            + {t("adblock.addComment")}
          </button>
          <span class="toolbar-spacer"></span>
          <button type="button" class="btn btn-sm btn-ghost" onclick={handleDeduplicate} title={t("adblock.deduplicate")}>
            <Icon name="sparkles" size={13} />
            <span>{t("adblock.deduplicate")}</span>
          </button>
        </div>

        <!-- Search & Filter -->
        <div class="search-row">
          <div class="search-input-wrap">
            <Icon name="search" size={14} />
            <input
              type="text"
              class="search-input"
              bind:value={searchQuery}
              placeholder={t("adblock.searchPlaceholder")}
            />
            {#if searchQuery}
              <button type="button" class="clear-x" onclick={() => (searchQuery = "")}>
                <Icon name="x" size={13} />
              </button>
            {/if}
          </div>
        </div>

        <div class="filter-chips">
          {#each [
            { id: "all", label: t("adblock.filter.all") },
            { id: "domain", label: t("adblock.filter.domain") },
            { id: "network", label: t("adblock.filter.network") },
            { id: "cosmetic", label: t("adblock.filter.cosmetic") },
            { id: "allow", label: t("adblock.filter.allow") },
            { id: "comment", label: t("adblock.filter.comment") },
            { id: "disabled", label: t("adblock.filter.disabled") },
          ] as f}
            <button
              type="button"
              class="filter-chip"
              class:active={listFilter === f.id}
              onclick={() => (listFilter = f.id as ListFilter)}
            >
              {f.label}
            </button>
          {/each}
        </div>

        <!-- Rule Rows -->
        <div class="rules-scroll">
          {#if filteredRules.length === 0}
            <div class="empty-list">
              <p>{doc.rules.length === 0 ? t("adblock.emptyList") : t("adblock.noMatch")}</p>
            </div>
          {:else}
            {#each visibleRules as rule (rule.id)}
              {@const badge = getRuleBadge(rule)}
              {@const compat = getRuleFormatCompatibility(rule)}
              {@const lineText = serializeRuleToUblock(rule)}
              <div
                class="rule-item"
                class:selected={rule.id === selectedRuleId}
                class:disabled={!rule.enabled}
                onclick={() => (selectedRuleId = rule.id)}
                role="button"
                tabindex="0"
                onkeydown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectedRuleId = rule.id;
                  }
                }}
              >
                <input
                  type="checkbox"
                  class="rule-check"
                  checked={rule.enabled}
                  onclick={(e) => e.stopPropagation()}
                  onchange={() => toggleRuleEnabled(rule.id)}
                  aria-label={t("adblock.toggleRule")}
                />
                <span class="rule-badge {badge.cls}">{badge.label}</span>
                <span class="rule-text mono" title={lineText}>{lineText || "—"}</span>
                {#if rule.kind !== "comment" && compat.hosts}
                  <span class="dns-dot" title={t("adblock.dnsCompatible")}>DNS</span>
                {/if}
              </div>
            {/each}

            {#if filteredRules.length > visibleLimit}
              <div class="load-more-row">
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => (visibleLimit += RENDER_PAGE_SIZE)}
                >
                  {t("adblock.loadMore", {
                    shown: String(visibleRules.length),
                    total: String(filteredRules.length),
                  })}
                </button>
              </div>
            {/if}
          {/if}
        </div>
      </div>

      <!-- Right: Visual Rule Editor Form -->
      <div class="panel editor-panel">
        {#if selectedRule}
          <RuleEditorForm
            rule={selectedRule}
            onchange={updateRule}
            ondelete={() => deleteRule(selectedRule.id)}
            onduplicate={() => duplicateRule(selectedRule.id)}
          />
        {:else}
          <div class="empty-editor">
            <Icon name="shield" size={32} />
            <h3>{t("adblock.selectOrAddTitle")}</h3>
            <p>{t("adblock.selectOrAddDesc")}</p>
            <div class="empty-editor-btns">
              <button type="button" class="btn btn-primary" onclick={() => addNewRule("domain")}>
                <Icon name="plus" size={14} />
                {t("adblock.addDomain")}
              </button>
              <button type="button" class="btn" onclick={() => addNewRule("cosmetic")}>
                <Icon name="plus" size={14} />
                {t("adblock.addCosmetic")}
              </button>
            </div>
          </div>
        {/if}
      </div>
    </div>
  {:else}
    <!-- Format Conversion & Export View -->
    <div class="panel export-panel">
      <div class="export-header">
        <div class="field-group">
          <span class="field-label">{t("adblock.targetFormat")}</span>
          <div class="format-cards">
            {#each FORMAT_LIST as fmt}
              <button
                type="button"
                class="format-card"
                class:active={doc.targetFormat === fmt.id}
                onclick={() => (doc.targetFormat = fmt.id)}
              >
                <span class="format-card-title">{fmt.label}</span>
                <span class="format-card-sub">
                  {fmt.domainOnly ? t("adblock.format.domainOnly") : t("adblock.format.fullSyntax")}
                </span>
              </button>
            {/each}
          </div>
        </div>

        <!-- Format-specific & Common Export Options -->
        <div class="export-options-bar">
          {#if doc.targetFormat === "dnsmasq"}
            <div class="opt-inline">
              <label class="field-label" for="dnsmasq-style">{t("adblock.dnsmasqStyle")}</label>
              <select
                id="dnsmasq-style"
                class="select compact-select"
                value={doc.exportOptions.dnsmasqStyle}
                onchange={(e) =>
                  (doc.exportOptions.dnsmasqStyle = e.currentTarget.value as DnsmasqStyle)}
              >
                <option value="nxdomain">address=/domain/ (NXDOMAIN)</option>
                <option value="zero-ip">address=/domain/0.0.0.0</option>
                <option value="local">local=/domain/</option>
              </select>
            </div>
          {:else if doc.targetFormat === "smartdns"}
            <div class="opt-inline">
              <label class="field-label" for="smartdns-style">{t("adblock.smartdnsStyle")}</label>
              <select
                id="smartdns-style"
                class="select compact-select"
                value={doc.exportOptions.smartdnsStyle}
                onchange={(e) =>
                  (doc.exportOptions.smartdnsStyle = e.currentTarget.value as SmartdnsStyle)}
              >
                <option value="soa">address /domain/# (SOA)</option>
                <option value="zero-ip">address /domain/0.0.0.0</option>
                <option value="domain-rules">domain-rules /domain/ -address #</option>
              </select>
            </div>
          {:else if doc.targetFormat === "hosts"}
            <div class="opt-inline">
              <label class="field-label" for="hosts-ip">{t("adblock.hostsIp")}</label>
              <select
                id="hosts-ip"
                class="select compact-select"
                value={doc.exportOptions.hostsIp}
                onchange={(e) =>
                  (doc.exportOptions.hostsIp = e.currentTarget.value as HostsIpStyle)}
              >
                <option value="0.0.0.0">0.0.0.0</option>
                <option value="127.0.0.1">127.0.0.1</option>
              </select>
            </div>
          {/if}

          <label class="checkbox-label">
            <input
              type="checkbox"
              checked={doc.exportOptions.includeComments}
              onchange={(e) => (doc.exportOptions.includeComments = e.currentTarget.checked)}
            />
            <span>{t("adblock.opt.includeComments")}</span>
          </label>

          <label class="checkbox-label">
            <input
              type="checkbox"
              checked={doc.exportOptions.deduplicate}
              onchange={(e) => (doc.exportOptions.deduplicate = e.currentTarget.checked)}
            />
            <span>{t("adblock.opt.deduplicate")}</span>
          </label>

          <label class="checkbox-label">
            <input
              type="checkbox"
              checked={doc.exportOptions.skipDisabled}
              onchange={(e) => (doc.exportOptions.skipDisabled = e.currentTarget.checked)}
            />
            <span>{t("adblock.opt.skipDisabled")}</span>
          </label>
        </div>

        <!-- Conversion Stats -->
        <div class="stat-grid">
          <div class="stat-card">
            <div class="stat-value">{exportOutput.exportedRules}</div>
            <div class="stat-label">{t("adblock.export.exported")}</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">{exportOutput.totalRules}</div>
            <div class="stat-label">{t("adblock.export.total")}</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">{exportOutput.skippedIncompatible}</div>
            <div class="stat-label">{t("adblock.export.skippedIncompatible")}</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">{exportOutput.skippedDuplicate + exportOutput.skippedDisabled}</div>
            <div class="stat-label">{t("adblock.export.skippedOther")}</div>
          </div>
        </div>

        {#if exportOutput.skippedIncompatible > 0}
          <div class="compat-notice">
            {t("adblock.export.incompatibleNotice", {
              count: String(exportOutput.skippedIncompatible),
              format: currentTargetMeta.label,
            })}
          </div>
        {/if}
      </div>

      <div class="export-output-header">
        <span class="field-label">
          {currentTargetMeta.label} · {formatByteSize(new TextEncoder().encode(exportOutput.text).byteLength)}
        </span>
        <div class="export-actions">
          <CopyButton text={exportOutput.text} />
          <button
            type="button"
            class="btn btn-primary btn-sm"
            onclick={downloadExportFile}
            disabled={!exportOutput.text}
          >
            <Icon name="download" size={14} />
            <span>{t("adblock.export.download")}</span>
          </button>
        </div>
      </div>

      <textarea
        class="textarea mono export-textarea"
        readonly
        value={exportOutput.text}
        placeholder={t("adblock.export.emptyOutput")}
      ></textarea>
    </div>
  {/if}
</div>

<!-- Paste / Import Modal -->
{#if showImportModal}
  <div
    class="modal-backdrop"
    onclick={() => (showImportModal = false)}
    role="presentation"
  >
    <div
      class="panel modal-card"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => {
        if (e.key === "Escape") showImportModal = false;
      }}
    >
      <div class="modal-header">
        <h3>{t("adblock.pasteImport")}</h3>
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showImportModal = false)}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="modal-body">
        <div class="form-grid-2">
          <div class="field-group">
            <label class="field-label" for="import-format">{t("adblock.importFormat")}</label>
            <select id="import-format" class="select" bind:value={importFormat}>
              <option value="auto">{t("adblock.autoDetect")}</option>
              {#each FORMAT_LIST as fmt}
                <option value={fmt.id}>{fmt.label}</option>
              {/each}
            </select>
          </div>

          <div class="field-group">
            <label class="field-label" for="import-mode">{t("adblock.importMode")}</label>
            <select id="import-mode" class="select" bind:value={importMode}>
              <option value="new">{t("adblock.importMode.new")}</option>
              <option value="append">{t("adblock.importMode.append")}</option>
              <option value="replace">{t("adblock.importMode.replace")}</option>
            </select>
          </div>
        </div>

        {#if importMode === "new"}
          <div class="field-group">
            <label class="field-label" for="import-name">{t("adblock.ruleSetName")}</label>
            <input id="import-name" type="text" class="input" bind:value={importName} />
          </div>
        {/if}

        <div class="field-group">
          <label class="field-label" for="import-textarea">{t("adblock.pasteRulesLabel")}</label>
          <textarea
            id="import-textarea"
            class="textarea mono"
            bind:value={importText}
            placeholder={"||ads.example.com^\n0.0.0.0 tracker.example.net\naddress=/ad.example.org/\naddress /metrics.example.com/#"}
          ></textarea>
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn" onclick={() => (showImportModal = false)}>
          {t("adblock.cancel")}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          disabled={!importText.trim()}
          onclick={confirmImport}
        >
          {t("adblock.importConfirm")}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .adblock-tool {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .top-bar {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 14px;
  }

  .doc-title-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .title-input-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 200px;
    color: var(--primary);
  }

  .doc-name-input {
    width: 100%;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text);
    font-size: 16px;
    font-weight: 600;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    transition: border-color 0.15s, background 0.15s;
  }

  .doc-name-input:hover,
  .doc-name-input:focus {
    outline: none;
    border-color: var(--border-strong);
    background: var(--bg);
  }

  .save-indicator {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .top-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dropdown-wrap {
    position: relative;
  }

  .dropdown-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    min-width: 190px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 4px;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .saved-menu {
    min-width: 240px;
    max-height: 280px;
    overflow-y: auto;
  }

  .dropdown-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    border: none;
    background: transparent;
    color: var(--text);
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    text-align: left;
  }

  .dropdown-item:hover,
  .dropdown-item.is-active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .saved-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .saved-meta {
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .mode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .mini-stats {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .visual-layout {
    display: grid;
    grid-template-columns: minmax(300px, 420px) minmax(0, 1fr);
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 960px) {
    .visual-layout {
      grid-template-columns: 1fr;
    }
  }

  .list-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
  }

  .quick-add-row {
    display: flex;
    gap: 6px;
  }

  .quick-btns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  .search-row {
    display: flex;
    gap: 6px;
  }

  .search-input-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 0 8px;
    color: var(--text-muted);
  }

  .search-input {
    width: 100%;
    border: none;
    background: transparent;
    padding: 6px 2px;
    color: var(--text);
    font-size: 13px;
  }

  .search-input:focus {
    outline: none;
  }

  .clear-x {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    display: inline-flex;
  }

  .filter-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .filter-chip {
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 11px;
    font-weight: 500;
  }

  .filter-chip.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .rules-scroll {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 600px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .rule-item {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 7px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: var(--bg);
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s;
  }

  .rule-item:hover {
    background: var(--bg-subtle);
  }

  .rule-item.selected {
    background: var(--primary-soft);
    border-color: var(--primary);
  }

  .rule-item.disabled {
    opacity: 0.52;
  }

  .rule-check {
    accent-color: var(--primary);
    flex-shrink: 0;
  }

  .rule-badge {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
    flex-shrink: 0;
    letter-spacing: 0.02em;
  }

  .badge-muted {
    background: var(--bg-hover);
    color: var(--text-muted);
  }

  .rule-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--text);
  }

  .dns-dot {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--success-soft);
    color: var(--success);
    flex-shrink: 0;
  }

  .load-more-row {
    display: flex;
    justify-content: center;
    padding: 8px 0;
  }

  .empty-list {
    padding: 28px 12px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }

  .editor-panel {
    padding: 14px;
  }

  .empty-editor {
    padding: 48px 20px;
    text-align: center;
    color: var(--text-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }

  .empty-editor h3 {
    margin: 0;
    color: var(--text);
    font-size: 15px;
  }

  .empty-editor p {
    margin: 0;
    font-size: 13px;
  }

  .empty-editor-btns {
    display: flex;
    gap: 8px;
    margin-top: 6px;
  }

  /* Export Panel */
  .export-panel {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .export-header {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .format-cards {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 8px;
  }

  @media (max-width: 820px) {
    .format-cards {
      grid-template-columns: repeat(2, 1fr);
    }
  }

  .format-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    text-align: left;
    transition: all 0.15s;
  }

  .format-card:hover {
    background: var(--bg-subtle);
  }

  .format-card.active {
    background: var(--primary-soft);
    border-color: var(--primary);
  }

  .format-card-title {
    font-weight: 600;
    font-size: 13px;
    color: var(--text);
  }

  .format-card.active .format-card-title {
    color: var(--primary);
  }

  .format-card-sub {
    font-size: 11px;
    color: var(--text-muted);
  }

  .export-options-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 18px;
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .opt-inline {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .compact-select {
    width: auto;
    padding: 5px 9px;
    font-size: 12px;
  }

  .compat-notice {
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 12px;
  }

  .export-output-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .export-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .export-textarea {
    min-height: 360px;
    font-size: 12.5px;
  }

  /* Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 100;
  }

  .modal-card {
    width: 100%;
    max-width: 620px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    box-shadow: var(--shadow-lg);
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .modal-header h3 {
    margin: 0;
    font-size: 16px;
  }

  .modal-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .form-grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  @media (max-width: 600px) {
    .form-grid-2 {
      grid-template-columns: 1fr;
    }
  }
</style>
