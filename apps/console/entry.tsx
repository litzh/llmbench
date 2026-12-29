const login = new URLSearchParams(location.hash.slice(1)).get('key')
if (login) {
  if (/^[a-f0-9]{64}$/.test(login)) sessionStorage.setItem('bench-console', login)
  history.replaceState(null, '', location.pathname + location.search)
}
// Separate entries keep the legacy console's global styles out of the shared Web Harness.
const target = new URLSearchParams(location.search)
if (!sessionStorage.getItem('bench-console') || target.has('special') || target.has('project')) {
  void import('./main')
} else {
  void import('./Workbench')
}
export {}
