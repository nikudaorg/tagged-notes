// Present only so the app can be installed as a standalone window, where shortcuts
// such as Ctrl+Tab, Cmd+W and Cmd+N reach the app instead of the browser. No caching.
self.addEventListener('fetch', () => {})
