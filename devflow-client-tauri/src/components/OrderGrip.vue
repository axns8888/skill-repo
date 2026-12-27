<script setup>
defineProps({ label:String });
</script>
<template>
  <button type="button" class="order-grip" :aria-label="`排序：${label}`" title="拖动排序，或聚焦后按方向键移动" @click.prevent.stop>
    <svg aria-hidden="true" width="14" height="20" viewBox="0 0 14 20" fill="currentColor"><circle v-for="n in 6" :key="n" :cx="n%2?4:10" :cy="4+6*Math.floor((n-1)/2)" r="1.65"/></svg>
  </button>
</template>
<style>
.order-grip{display:inline-grid;place-items:center;flex:none;width:26px;height:32px;border:none;border-radius:6px;background:transparent;color:var(--df-muted);padding:0;touch-action:none;user-select:none;cursor:grab!important;vertical-align:middle}.order-grip svg{pointer-events:none}.order-grip:hover,.order-grip:focus-visible{color:var(--df-accent);background:var(--df-tint)}.order-grip:focus-visible{outline:2px solid currentColor}.order-ghost{opacity:.42;background:var(--df-tint)!important}.order-moving{pointer-events:none;box-shadow:0 6px 22px #00182526;background:var(--df-surface);cursor:grabbing}.order-name{display:flex;align-items:center;gap:6px;min-width:0}.order-name>div{min-width:0;overflow-wrap:anywhere}
</style>
