import { createApp } from 'vue';
import App from './App.vue';
import { makeRoomForKeyboard, trackPointerUse } from './utils/inputMethods';
import { waitForSafeAreas } from './utils/safeAreas';
import './style.css';
import './flow.css';

// index.html puts an explanation in place of #app when the browser is too old.
if (document.getElementById('app')) {
  trackPointerUse();
  makeRoomForKeyboard();
  waitForSafeAreas();
  createApp(App).mount('#app');
}
