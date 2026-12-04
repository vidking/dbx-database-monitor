<script lang="ts">
  import { formatNumber } from "../monitor/format";

  let { label, values, empty, unavailable, digits = 0 }: { label: string; values: (number | null)[]; empty: string; unavailable: string; digits?: number } = $props();

  const WIDTH = 300;
  const HEIGHT = 56;

  let known = $derived(values.filter((value): value is number => value !== null));
  // Headroom keeps a flat series away from the top edge, where it reads as a rule.
  let max = $derived(Math.max(1, ...known) * 1.25);
  // A null value ends the line segment instead of being drawn as zero.
  let path = $derived.by(() => {
    const step = WIDTH / Math.max(1, values.length - 1);
    let drawing = false;
    return values
      .map((value, index) => {
        if (value === null) {
          drawing = false;
          return "";
        }
        const point = `${(index * step).toFixed(1)} ${(HEIGHT - 2 - (value / max) * (HEIGHT - 4)).toFixed(1)}`;
        const command = drawing ? `L${point}` : `M${point}h0.01`;
        drawing = true;
        return command;
      })
      .join("");
  });
</script>

<figure class="card">
  <figcaption>
    <span class="muted">{label}</span>
    <strong>{formatNumber(values.at(-1) ?? null, digits)}</strong>
  </figcaption>
  {#if known.length < 2}
    <div class="placeholder muted">{values.length > 1 && known.length === 0 ? unavailable : empty}</div>
  {:else}
    <svg viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="none" role="img" aria-label="{label}, max {formatNumber(Math.max(...known), digits)}">
      <line x1="0" y1={HEIGHT - 1} x2={WIDTH} y2={HEIGHT - 1} />
      <path d={path} />
    </svg>
    <div class="muted max">max {formatNumber(Math.max(...known), digits)}</div>
  {/if}
</figure>

<style>
  figure { margin: 0; }
  figcaption { display: flex; justify-content: space-between; gap: 8px; }
  svg, .placeholder { width: 100%; height: 56px; display: block; }
  .placeholder { display: grid; place-items: center; }
  path { fill: none; stroke: var(--dm-primary); stroke-width: 1.5; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  line { stroke: var(--dm-border); vector-effect: non-scaling-stroke; }
  .max { font-size: 11px; text-align: right; }
</style>
