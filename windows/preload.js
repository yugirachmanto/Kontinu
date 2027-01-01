const { contextBridge, ipcRenderer } = require('electron')

// message: {"role":"struk"|"<id stall>","name":"Dapur","ip":"192.168.1.50","data":"<base64 ESC/POS>"}
contextBridge.exposeInMainWorld('KontinuWindows', {
  print: message => ipcRenderer.invoke('print', String(message)),
})
