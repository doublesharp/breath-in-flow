<template>
  <section class="space-y-6">
    <div class="chart-card">
      <h3>Wearable devices</h3>
      <div v-if="provider" class="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p class="text-sm text-secondary">{{ provider.name }} connected. Last synced just now.</p>
        <button type="button" class="btn-secondary" @click="provider = null">Disconnect</button>
      </div>
      <ul v-else class="mt-3 grid gap-3 md:grid-cols-3">
        <li v-for="option in providers" :key="option.id">
          <button
            type="button"
            class="w-full rounded-xl border border-line-subtle bg-surface-inset p-4 text-left"
            @click="provider = option"
          >
            <span class="block font-semibold text-primary">{{ option.name }}</span>
            <span class="text-sm text-muted">{{ option.description }}</span>
          </button>
        </li>
      </ul>
    </div>
    <StressChart
      v-if="stress"
      title="Stress levels during last session"
      :pre-data="stress.preSession.stress"
      :during-data="stress.duringSession.stress"
      :post-data="stress.postSession.stress"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import { useStorage } from '../composables';
import { garminService } from '../services/wearables/garmin';
import type { SessionBiometrics } from '../services/wearables/types';
import StressChart from './charts/StressChart.vue';

const providers = [
  { id: 'garmin', name: 'Garmin Connect', description: 'Stress and HRV' },
  { id: 'apple', name: 'Apple Health', description: 'HRV, heart rate and SpO2' },
  { id: 'fitbit', name: 'Fitbit', description: 'Heart rate and sleep' },
];
const provider = ref(garminService.isConnected() ? providers[0] : null);
const stress = shallowRef<SessionBiometrics | null>(null);

const { getAllSessions } = useStorage();
const MINUTE = 60_000;

watch(
  provider,
  async (connected) => {
    stress.value = null;
    if (!connected) return;
    // Without a session, a sample window shows what the chart looks like.
    const latest = getAllSessions()[0];
    const start = latest ? new Date(latest.startedAt) : new Date(Date.now() - 30 * MINUTE);
    const end = latest?.completedAt
      ? new Date(latest.completedAt)
      : new Date(start.getTime() + (latest ? 10 : 20) * MINUTE);
    const biometrics = await garminService.getSessionBiometrics(start, end);
    if (provider.value === connected) stress.value = biometrics;
  },
  { immediate: true }
);
</script>
