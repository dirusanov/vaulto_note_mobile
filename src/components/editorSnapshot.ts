/**
 * The editor page pushes its HTML to React Native after every change.
 *
 * Normally the app pulls the text (tentap getHTML) 150 ms after typing stops,
 * which is a WebView round trip. Leaving with Home in that window lost the last
 * keystrokes: Android pauses the WebView in the background, so the pull only
 * answered once the app came back, or never if the system closed it. A pushed
 * copy is already on the RN side when the app goes to the background.
 *
 * tiptap keeps its Editor on the `.ProseMirror` element (`dom.editor`).
 * Kept as a string: Hermes release builds have no function source.
 */
export const EDITOR_SNAPSHOT_MESSAGE_TYPE = 'vaulto-editor-html-snapshot';

export const getEditorSnapshotJs = (): string => String.raw`
(function () {
  if (window.__vaultoEditorSnapshot) return;
  window.__vaultoEditorSnapshot = true;
  var queued = false;
  var send = function (editor) {
    queued = false;
    try {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        type: '${EDITOR_SNAPSHOT_MESSAGE_TYPE}',
        payload: editor.getHTML()
      }));
    } catch (error) {}
  };
  var attach = function () {
    var dom = document.querySelector('.ProseMirror');
    var editor = dom && dom.editor;
    if (!editor || typeof editor.on !== 'function') return false;
    if (dom.__vaultoSnapshotAttached) return true;
    dom.__vaultoSnapshotAttached = true;
    editor.on('update', function () {
      // One message per burst of changes in the same task (e.g. a paste).
      if (queued) return;
      queued = true;
      Promise.resolve().then(function () { send(editor); });
    });
    return true;
  };
  if (!attach()) {
    var timer = setInterval(function () { if (attach()) clearInterval(timer); }, 250);
  }
})();
`;
