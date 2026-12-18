<template>
  <header class="panel-header">
    <div class="heading-row">
      <h3><slot /></h3>
      <slot name="badge" />
      <div v-if="$slots.actions" class="heading-actions"><slot name="actions" /></div>
    </div>
  </header>
</template>

<style scoped>
.panel-header {
  flex: none;
  min-width: 0;
}
.heading-row {
  display: flex;
  align-items: center;
  gap: var(--ea-space-2);
  min-height: 28px;
}
.heading-row::before {
  content: '';
  flex: 0 0 4px;
  height: 18px;
  background: var(--ea-accent);
}
.heading-row h3 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--ea-fg);
  font-size: 18px;
  font-weight: 700;
  line-height: 24px;
  letter-spacing: 1px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.heading-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--ea-space-2);
}
.panel-header::after {
  content: '';
  display: block;
  height: 2px;
  margin-top: 3px;
  background: linear-gradient(90deg, var(--ea-gold), transparent);
  opacity: 0.3;
}

html[data-theme='light'] .panel-header::after {
  background: var(--ea-border);
  opacity: 0.65;
}
</style>
