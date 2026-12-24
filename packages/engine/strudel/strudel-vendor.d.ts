declare module '@strudel/core'
declare module '@strudel/mini'
declare module 'superdough'
declare module '*?worker&inline' {
  const WorkerModule: new () => Worker
  export default WorkerModule
}
