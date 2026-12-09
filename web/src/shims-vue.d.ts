// Fuer Werkzeuge ohne Vue-Unterstuetzung (z. B. typescript-eslint). vue-tsc nutzt die echten Typen der .vue-Dateien.
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent;
  export default component;
}
