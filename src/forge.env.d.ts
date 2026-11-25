/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />

// shortcut: untyped; removed with the Squirrel maker in phase 4.
declare module 'electron-squirrel-startup' {
  const started: boolean;
  export default started;
}
