<template>
  <div class="card-solid py-8 text-center" role="alert">
    <h2 class="text-lg font-semibold text-primary">This page could not be loaded</h2>
    <p class="mt-2 text-sm text-muted">Check your connection, then reload the app.</p>
    <button class="btn-primary mt-5" @click="reload">Reload</button>
  </div>
</template>

<script setup lang="ts">
// After an update the old page files are gone, so trying the same import again cannot work.
function reload() {
  window.location.reload();
}
</script>
