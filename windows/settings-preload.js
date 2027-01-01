const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('printerSettings', {
  load: () => ipcRenderer.invoke('settings:load'),
  save: targets => ipcRenderer.invoke('settings:save', targets),
  test: target => ipcRenderer.invoke('settings:test', target),
})
