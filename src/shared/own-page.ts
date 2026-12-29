/**
 * The settings page opens in a tab, as a website does, so only the address tells them apart.
 * The browser fills it in. Messages of the background script carry no `origin`, only this.
 */
export function isOwnPage({ url }: chrome.runtime.MessageSender): boolean {
  return url?.startsWith(`chrome-extension://${chrome.runtime.id}/`) ?? false;
}
