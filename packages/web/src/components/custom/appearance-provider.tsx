import { ReactNode, useEffect } from 'react';
import { usePlatform } from '../../hooks/use-platform';
import i18n from '../../i18n';

/**
 * Applies the platform's white-label appearance to the document: title,
 * primary color and favicon. The resolved branding is edition-gated by the
 * API, so the client never decides what is allowed.
 */
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const { data } = usePlatform();

  useEffect(() => {
    if (!data) return;
    const { branding } = data;

    document.title = `${branding.websiteName} · Admin console`;

    if (!localStorage.getItem('i18nextLng') && data.settings.defaultLanguage) {
      if (i18n.language !== data.settings.defaultLanguage) {
        void i18n.changeLanguage(data.settings.defaultLanguage);
      }
    }
    document.documentElement.style.setProperty(
      '--accent-9',
      branding.primaryColor,
    );
    document.documentElement.style.setProperty(
      '--accent-10',
      branding.primaryColor,
    );
    document.documentElement.style.setProperty(
      '--accent-11',
      branding.primaryColor,
    );

    if (branding.favIconUrl) {
      let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!icon) {
        icon = document.createElement('link');
        icon.rel = 'icon';
        document.head.appendChild(icon);
      }
      icon.href = branding.favIconUrl;
    }
  }, [data]);

  return <>{children}</>;
}
