const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

module.exports = {
  packagerConfig: {
    asar: true,
    // Our icon everywhere: Forge picks assets/icon.ico for the Windows exe.
    icon: 'assets/icon',
    executableName: 'gargantua',
    // Ships the icons in resources/assets for the window, taskbar and notifications.
    extraResource: ['assets'],
    win32metadata: { CompanyName: 'kevin-250', ProductName: 'Argus', FileDescription: 'Argus' },
    // Verify the cached Electron zip with the checksums the electron package ships, instead of fetching SHASUMS256.txt from GitHub.
    download: { checksums: require('electron/checksums.json') },
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: { setupIcon: 'assets/icon.ico' },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: { options: { name: 'gargantua', icon: 'assets/icon.png', categories: ['Development'], homepage: 'https://github.com/kevin-250/Gargantua-app' } },
    },
    // Fedora (.rpm) and Arch (.pkg.tar.zst) are built with fpm from the packaged app in CI (.github/workflows/release.yml):
    // Forge's rpm maker breaks on current rpmbuild ("cp: cannot stat 'usr/*'").
    // Microsoft Store package. Unsigned on purpose: the Store signs it. The identity comes from Partner Center
    // (Product identity page) through the MSIX_* repo variables, so the maker only runs when they are set.
    ...(process.env.MSIX_IDENTITY
      ? [{
          name: '@electron-forge/maker-msix',
          platforms: ['win32'],
          config: {
            sign: false,
            // Without this the tool looks for an SDK folder named after packageMinOSVersion, which the build machine
            // doesn't have: use the newest installed Windows SDK that has makeappx.exe.
            windowsKitPath: (() => {
              const fs = require('node:fs');
              const path = require('node:path');
              const bin = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
              const found = (fs.existsSync(bin) ? fs.readdirSync(bin) : [])
                .filter((v) => fs.existsSync(path.join(bin, v, 'x64', 'makeappx.exe')))
                .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
              return found.length ? path.join(bin, found[found.length - 1], 'x64') : undefined;
            })(),
            packageAssets: require('node:path').join(__dirname, 'assets', 'msix'),
            manifestVariables: {
              packageIdentity: process.env.MSIX_IDENTITY,
              publisher: process.env.MSIX_PUBLISHER.replace(/^CN=/, ''),
              publisherDisplayName: process.env.MSIX_PUBLISHER_DISPLAY_NAME,
              packageDisplayName: 'Argus',
              appDisplayName: 'Argus',
              packageDescription: 'Run Claude Code, Codex and other coding agents side by side in one clean view.',
              // MSIX versions need four parts; the Store requires the last one to be 0.
              packageVersion: `${require('./package.json').version}.0`,
              // The Store rejects MSIX packages whose minimum Windows is 10.0.17134 or older (the tool's default is 14393).
              packageMinOSVersion: '10.0.17763.0',
            },
          },
        }]
      : []),
  ],
  hooks: {
    // The UI is English only: drop Chromium's other 54 locale packs (~44 MB).
    packageAfterExtract: async (_config, buildPath) => {
      const fs = require('node:fs/promises');
      const dir = require('node:path').join(buildPath, 'locales');
      // macOS keeps them inside the framework bundle (no top-level locales folder): nothing to drop there.
      for (const f of await fs.readdir(dir).catch(() => [])) if (f !== 'en-US.pak') await fs.rm(require('node:path').join(dir, f));
    },
  },
  plugins: [
    {
      name: '@electron-forge/plugin-vite',
      config: {
        // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
        // If you are familiar with Vite configuration, it will look really familiar.
        build: [
          {
            // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
            entry: 'src/main/main.ts',
            config: 'vite.main.config.mjs',
            target: 'main',
          },
          {
            entry: 'src/preload/preload.ts',
            config: 'vite.preload.config.mjs',
            target: 'preload',
          },
        ],
        renderer: [
          {
            name: 'main_window',
            config: 'vite.renderer.config.mjs',
          },
        ],
      },
    },
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
