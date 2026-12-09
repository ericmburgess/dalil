import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource-variable/spline-sans-mono';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { APP_NAME } from '../../name';

const theme = new URLSearchParams(location.search).get('theme');
document.title = APP_NAME;
document.documentElement.dataset.theme = theme === 'daylight' ? 'daylight' : 'dusk';
mount(App, { target: document.getElementById('app')! });
