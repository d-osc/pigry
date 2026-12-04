/** The Extension Store menu: find extensions and install them. */
import { ExtensionStore } from './ExtensionStore';
import './ExtensionsScreen.css';

export function ExtensionsScreen() {
  return (
    <div className="screen extensions-screen">
      <div className="screen-body extensions-screen__body">
        <ExtensionStore />
      </div>
    </div>
  );
}
