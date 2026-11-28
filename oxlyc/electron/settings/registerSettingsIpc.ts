import { registerNotificationSettingsIpc } from "./notificationSettingsIpc";
import { registerProjectLocationIpc } from "./projectLocationIpc";
import { registerCollaborationSettingsIpc } from "./collaborationSettingsIpc";
import { registerCrewAcceptanceIpc } from "./crewAcceptanceIpc";
import { registerGraphicsSettingsIpc } from "./graphicsSettingsIpc";
import type { CollaborationSettings } from "./collaborationSettings";

export function registerSettingsIpc(options: { onCollaborationChanged?: (settings: CollaborationSettings) => void } = {}): void {
  registerProjectLocationIpc();
  registerNotificationSettingsIpc();
  registerCollaborationSettingsIpc({ onChanged: options.onCollaborationChanged });
  registerCrewAcceptanceIpc();
  registerGraphicsSettingsIpc();
}
