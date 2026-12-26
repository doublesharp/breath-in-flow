import { createApp } from 'vue';
import App from './App.vue';
import './style.css';
import './flow.css';

// index.html puts an explanation in place of #app when the browser is too old.
if (document.getElementById('app')) createApp(App).mount('#app');
