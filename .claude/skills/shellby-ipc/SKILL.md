---
name: shellby-ipc
description: Add or change an IPC channel in Shellby the house way (handler with an argument schema from ipc-args.js, preload bridge, renderer call, test). Use whenever adding ipcMain.handle / ipcRenderer.invoke, a new renderer→main call, or when the ipc-unchecked test fails.
---

# Adding a Shellby IPC channel

1. **Find the neighbours.** Grep `ipcMain.handle('<prefix>:` for the feature's existing channels and copy their style. Check the module for a local `obj`, `list` or `text` helper before importing new ones.
2. **Handler with a schema.** Every handler that takes arguments gets a third argument: one check per argument, from `src/main/ipc-args.js` (`str`, `text(max)`, `obj({...})`, `list(check)`, `opt`, `either`, `ID`, ...). Read the top of that file for the full set.
   ```js
   ipcMain.handle('notes:move', (_e, args) => move(args), [obj({ id: ID, to: str({ max: 200 }) })]);
   ```
   The schema bounds shape and size; authorization (is the path inside the project, is the plugin listed) stays in the handler.
3. **Never add** to `test/fixtures/ipc-unchecked.json`: it only shrinks. If you touched a listed channel, give it a schema and remove it from the list.
4. **Preload.** Expose the call in `src/preload/` next to its siblings, with a JSDoc type so `npm run typecheck` covers the renderer.
5. **Renderer.** Handle the rejection with a friendly message; never leave a silent catch.
6. **Test.** A `node:test` in `test/` for the handler's logic, including a refused malformed argument.
7. Run the `shellby-check` skill.
