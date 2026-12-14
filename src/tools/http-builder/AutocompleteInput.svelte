<script lang="ts">
  interface Props {
    value: string;
    options: string[];
    placeholder?: string;
  }

  let { value = $bindable(""), options, placeholder = "" }: Props = $props();

  const listboxId = `ac-${Math.random().toString(36).slice(2, 9)}`;
  let open = $state(false);
  let activeIndex = $state(0);

  let suggestions = $derived.by(() => {
    if (options.length === 0) return [];
    const q = value.trim().toLowerCase();
    if (!q) return options;
    const prefix: string[] = [];
    const contains: string[] = [];
    for (const item of options) {
      const lower = item.toLowerCase();
      if (lower.startsWith(q)) {
        prefix.push(item);
      } else if (lower.includes(q)) {
        contains.push(item);
      }
    }
    return [...prefix, ...contains];
  });

  $effect(() => {
    suggestions;
    activeIndex = 0;
  });

  function selectOption(option: string) {
    value = option;
    open = false;
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      if (suggestions.length > 0) {
        open = true;
        e.preventDefault();
      }
      return;
    }
    if (!open || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % suggestions.length;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
    } else if (e.key === "Enter") {
      const picked = suggestions[activeIndex];
      if (picked) {
        e.preventDefault();
        selectOption(picked);
      }
    } else if (e.key === "Escape") {
      open = false;
    }
  }
</script>

<div class="ac-wrap">
  <input
    type="text"
    class="input mono"
    {placeholder}
    bind:value
    role="combobox"
    aria-controls={listboxId}
    aria-expanded={open && suggestions.length > 0}
    aria-autocomplete="list"
    autocomplete="off"
    onfocus={() => (open = true)}
    oninput={() => (open = true)}
    onblur={() => (open = false)}
    onkeydown={handleKeydown}
  />

  {#if open && suggestions.length > 0}
    <ul id={listboxId} class="ac-menu" role="listbox">
      {#each suggestions as item, i (item)}
        <li role="option" aria-selected={i === activeIndex}>
          <button
            type="button"
            class="ac-item mono"
            class:active={i === activeIndex}
            onmousedown={(e) => {
              e.preventDefault();
              selectOption(item);
            }}
            onmouseenter={() => (activeIndex = i)}
          >
            {item}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .ac-wrap {
    position: relative;
    width: 100%;
  }

  .ac-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 40;
    margin: 0;
    padding: 4px;
    list-style: none;
    max-height: 220px;
    overflow-y: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-md);
  }

  .ac-item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 6px 9px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    line-height: 1.35;
    word-break: break-all;
  }

  .ac-item.active,
  .ac-item:hover {
    background: var(--primary-soft);
    color: var(--primary);
  }
</style>
