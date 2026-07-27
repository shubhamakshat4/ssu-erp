/**
 * platform/notification — Templates, dispatch, in-app inbox
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * `dispatch` never throws and never returns a failure. A leave approval that
 * rolls back because a notification template was missing is a far worse
 * outcome than an approval nobody was told about.
 */
export {
  dispatch,
  dispatchMany,
  getMyNotifications,
  getSentMail,
  getTemplates,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  saveTemplate,
  type DispatchInput,
  type NotificationView,
} from '@/modules/platform/notification/application/notification.service';

export {
  NOTIFICATION_TEMPLATES,
  fallbackFor,
  missingPlaceholders,
  placeholdersIn,
  render,
  renderTemplate,
  type NotificationTemplateCode,
  type RenderedNotification,
  type TemplatePayload,
} from '@/modules/platform/notification/domain/template';
