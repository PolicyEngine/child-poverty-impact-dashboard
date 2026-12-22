import type { Metadata } from 'next';
import './globals.css';
import LayoutShell from './LayoutShell';

const SITE_URL = 'https://policyengine.org/us/child-poverty-impact-dashboard';
const SITE_TITLE = 'Child Poverty Impact Dashboard | PolicyEngine';
const SITE_DESCRIPTION =
  'Model how policy reforms affect child poverty in any US state or DC. Simulate CTC, EITC, SNAP, child allowance, universal basic income, and other reforms with PolicyEngine microsimulation.';

export const metadata: Metadata = {
  title: {
    default: SITE_TITLE,
    template: '%s | Child Poverty Impact Dashboard',
  },
  description: SITE_DESCRIPTION,
  // Pages reached from here must not get the report settings in the address.
  referrer: 'strict-origin',
  metadataBase: new URL(SITE_URL),
  alternates: {
    canonical: '/',
  },
  keywords: [
    'child poverty',
    'policy reform',
    'Child Tax Credit',
    'CTC',
    'EITC',
    'SNAP',
    'child allowance',
    'universal basic income',
    'microsimulation',
    'PolicyEngine',
    'poverty reduction',
    'tax policy',
    'US states',
  ],
  authors: [{ name: 'PolicyEngine', url: 'https://policyengine.org' }],
  creator: 'PolicyEngine',
  publisher: 'PolicyEngine',
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: SITE_URL,
    siteName: 'Child Poverty Impact Dashboard',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Child Poverty Impact Dashboard: model state and federal reforms to child tax credits, EITCs, SNAP, and child allowances',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/og-image.png'],
    creator: '@ThePolicyEngine',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico' },
    ],
    apple: '/apple-touch-icon.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Child Poverty Impact Dashboard',
    description: SITE_DESCRIPTION,
    url: SITE_URL,
    applicationCategory: 'Government',
    operatingSystem: 'Web',
    creator: {
      '@type': 'Organization',
      name: 'PolicyEngine',
      url: 'https://policyengine.org',
    },
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    featureList: [
      'Child Tax Credit simulations',
      'EITC reform modeling',
      'SNAP policy analysis',
      'State and congressional district results',
      'Household impact calculations',
      'Distributional analysis by income decile',
    ],
  };

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body className="min-h-screen bg-white flex flex-col">
        <LayoutShell>{children}</LayoutShell>
      </body>
    </html>
  );
}
