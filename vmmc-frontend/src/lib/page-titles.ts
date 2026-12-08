/** The browser tab title of each page; the root layout adds the system's name after it. One name per page whatever the role,
 * because the server writes the title before it knows who is signed in. */
export const PAGE_TITLES = {
  '/dashboard': 'Dashboard',
  '/upload': 'Health Documents',
  '/compliance': 'Compliance Records',
  '/notifications': 'Notifications',
  '/profile': 'Profile',
  '/login': 'Log In',
  '/signup': 'Create Account',
  '/forgot-password': 'Forgot Password',
  '/first-login': 'Set New Password',
  '/privacy': 'Privacy Notice',
} as const
