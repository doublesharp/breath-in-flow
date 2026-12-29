<template>
  <section class="space-y-6">
    <div class="chart-card">
      <h3>Wearable demo</h3>
      <p class="mt-3 text-sm text-secondary">
        This chart uses simulated readings from a sample session. It never accesses your devices or practice history.
      </p>
      <button
        type="button"
        class="btn-secondary mt-3"
        :aria-expanded="!!demo"
        @click="demo = demo ? null : createDemoSession()"
      >
        {{ demo ? 'Hide demo chart' : 'Show demo chart' }}
      </button>
    </div>
    <StressChart v-if="demo" title="Simulated stress levels" v-bind="demo" />
  </section>
</template>

<script setup lang="ts">
import { shallowRef } from 'vue';
import { createDemoSession } from '../services/wearables/demo';
import StressChart from './charts/StressChart.vue';

const demo = shallowRef<ReturnType<typeof createDemoSession> | null>(null);
</script>
