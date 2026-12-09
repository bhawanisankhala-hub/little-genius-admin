
/**
 * LITTLE GENIUS ADMIN PANEL
 * NOTIFICATION SERVICE
 */

import {
  getStateValue,
  setState
} from "../core/state.js";

const MAX_NOTIFICATIONS = 50;

/**
 * Add a notification.
 */
export function addNotification({
  title,
  message,
  type = "info",
  duration = 4000
}) {
  const notification = {
    id: crypto.randomUUID(),
    title: title || "Notification",
    message: message || "",
    type,
    createdAt: new Date().toISOString(),
    read: false
  };

  const existing = getStateValue("notifications") || [];

  const notifications = [
    notification,
    ...existing
  ].slice(0, MAX_NOTIFICATIONS);

  setState({
    notifications,
    unreadNotifications: notifications.filter(
      (item) => !item.read
    ).length
  });

  if (duration > 0) {
    setTimeout(() => {
      removeNotification(notification.id);
    }, duration);
  }

  return notification.id;
}

/**
 * Remove notification.
 */
export function removeNotification(id) {
  const notifications = (
    getStateValue("notifications") || []
  ).filter((item) => item.id !== id);

  setState({
    notifications,
    unreadNotifications: notifications.filter(
      (item) => !item.read
    ).length
  });
}

/**
 * Mark notification as read.
 */
export function markNotificationRead(id) {
  const notifications = (
    getStateValue("notifications") || []
  ).map((item) =>
    item.id === id
      ? { ...item, read: true }
      : item
  );

  setState({
    notifications,
    unreadNotifications: notifications.filter(
      (item) => !item.read
    ).length
  });
}

/**
 * Mark all notifications as read.
 */
export function markAllNotificationsRead() {
  const notifications = (
    getStateValue("notifications") || []
  ).map((item) => ({
    ...item,
    read: true
  }));

  setState({
    notifications,
    unreadNotifications: 0
  });
}

/**
 * Clear all notifications.
 */
export function clearNotifications() {
  setState({
    notifications: [],
    unreadNotifications: 0
  });
}

/**
 * Convenient notification methods.
 */
export const notify = {
  success: (title, message) =>
    addNotification({ title, message, type: "success" }),

  error: (title, message) =>
    addNotification({ title, message, type: "error" }),

  warning: (title, message) =>
    addNotification({ title, message, type: "warning" }),

  info: (title, message) =>
    addNotification({ title, message, type: "info" })
};
