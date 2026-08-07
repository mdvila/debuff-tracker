'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The only surface the renderer gets. No node, no fs, no ipcRenderer itself.
contextBridge.exposeInMainWorld('api', {
  listIcons: () => ipcRenderer.invoke('icons:list'),
  importIcons: () => ipcRenderer.invoke('icons:import'),
  deleteIcon: (id) => ipcRenderer.invoke('icons:delete', id),
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  paths: () => ipcRenderer.invoke('app:paths'),
  reveal: (target) => ipcRenderer.invoke('app:reveal', target),
});