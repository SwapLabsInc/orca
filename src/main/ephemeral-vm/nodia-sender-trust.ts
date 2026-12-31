type WindowEvent = Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>

let isOwnPage: ((event: WindowEvent) => boolean) | undefined

/** The desktop sets this at startup. A host without windows never does, so it trusts no sender. */
export function setNodiaSenderCheck(check: (event: WindowEvent) => boolean): void {
  isOwnPage = check
}

const fromWindow = (event: object): event is WindowEvent =>
  'sender' in event && 'senderFrame' in event

export function isTrustedNodiaSender(event: object): boolean {
  return fromWindow(event) && isOwnPage?.(event) === true
}
