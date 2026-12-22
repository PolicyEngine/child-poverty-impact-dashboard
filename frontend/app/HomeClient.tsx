'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

// Feature card with staggered animation
function FeatureCard({
  icon,
  title,
  description,
  delay,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  delay: number;
}) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setIsVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);

  return (
    <div
      className={`card card-hover group transition-all duration-500 ${
        isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
      }`}
    >
      <div className="w-12 h-12 rounded-xl bg-pe-teal-50 flex items-center justify-center mb-4 group-hover:bg-pe-teal-100 group-hover:scale-110 transition-all duration-300">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-pe-gray-800 mb-2">{title}</h3>
      <p className="text-pe-gray-500 text-sm leading-relaxed">{description}</p>
    </div>
  );
}

// Reform card component
function ReformCard({
  title,
  description,
  icon,
  delay,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  delay: number;
}) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setIsVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);

  return (
    <div
      className={`group relative bg-white border border-pe-gray-100 rounded-xl p-5 transition-all duration-500 hover:border-pe-teal-200 hover:shadow-lg hover:-translate-y-1 ${
        isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
      }`}
    >
      <div className="flex items-start gap-4">
        <div className="w-10 h-10 rounded-lg bg-pe-teal-50 flex items-center justify-center flex-shrink-0 group-hover:bg-pe-teal-100 transition-colors">
          {icon}
        </div>
        <div>
          <h4 className="font-semibold text-pe-gray-800 mb-1 group-hover:text-pe-teal-700 transition-colors">
            {title}
          </h4>
          <p className="text-sm text-pe-gray-500 leading-relaxed">{description}</p>
        </div>
      </div>
      <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-pe-teal-500/0 via-pe-teal-500/0 to-pe-teal-500/0 group-hover:from-pe-teal-500/5 group-hover:to-transparent transition-all duration-500" />
    </div>
  );
}

export default function HomePage() {
  const [heroVisible, setHeroVisible] = useState(false);

  useEffect(() => {
    setHeroVisible(true);
  }, []);

  return (
    <div className="relative">
      {/* Background decorations */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1200px] h-[600px] bg-gradient-radial from-pe-teal-100/40 via-transparent to-transparent" />
        <div className="absolute top-40 right-0 w-96 h-96 bg-pe-teal-50/50 rounded-full blur-3xl" />
        <div className="absolute top-80 left-0 w-64 h-64 bg-pe-teal-100/30 rounded-full blur-3xl" />
      </div>

      {/* Hero Section */}
      <section className="relative pt-32 pb-24 px-6">
        <div className="max-w-7xl mx-auto">
          <div
            className={`text-center max-w-4xl mx-auto transition-all duration-1000 ${
              heroVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
            }`}
          >
            {/* Main headline */}
            <h1 className="text-display font-bold text-pe-gray-900 mb-6 leading-tight">
              Explore how policy reforms{' '}
              <span className="text-gradient">affect child poverty</span>
            </h1>

            {/* Subheadline */}
            <p className="text-xl text-pe-gray-500 mb-10 max-w-2xl mx-auto leading-relaxed">
              Choose any state or DC and see how CTC expansions, EITC reforms, SNAP
              changes, and state programs could change child poverty there. Add your
              household to see how they could affect your family.
            </p>

            {/* CTA Buttons */}
            <div className="flex flex-col sm:flex-row justify-center gap-4">
              <Link href="/report" className="btn btn-primary btn-lg group">
                <span>Build Report</span>
                <svg
                  className="w-5 h-5 group-hover:translate-x-1 transition-transform"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 7l5 5m0 0l-5 5m5-5H6"
                  />
                </svg>
              </Link>
              <a
                href="https://www.policyengine.org/us/state-eitcs-ctcs"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-lg"
              >
                <span>Explore existing state credits</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className="relative py-20 px-6 bg-pe-gray-50/50">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="section-title">What You Can Do</h2>
            <p className="section-subtitle mx-auto">
              Explore comprehensive policy analysis tools designed for researchers,
              policymakers, and advocates.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            <FeatureCard
              delay={200}
              icon={
                <svg className="w-6 h-6 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
              }
              title="Model Policy Reforms"
              description="Apply federal CTC and EITC presets, change SNAP rules, create a child allowance or universal basic income, and adjust the credits and exemptions available in each state."
            />

            <FeatureCard
              delay={400}
              icon={
                <svg className="w-6 h-6 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              }
              title="State and District Results"
              description="Run a report for any state or DC, one at a time, with income effects for each congressional district."
            />

            <FeatureCard
              delay={600}
              icon={
                <svg className="w-6 h-6 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
                </svg>
              }
              title="Comprehensive Metrics"
              description="View the combined cost, child poverty change, and effects by income decile of the reforms you select."
            />
          </div>
        </div>
      </section>

      {/* Available Reforms Section */}
      <section className="relative py-20 px-6">
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between mb-12">
            <div>
              <h2 className="section-title">Available Policy Reforms</h2>
              <p className="section-subtitle">
                Explore a comprehensive suite of federal and state policy levers.
              </p>
            </div>
            <Link
              href="/report"
              className="btn btn-ghost mt-4 lg:mt-0 self-start lg:self-auto"
            >
              Explore all options
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </Link>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            <ReformCard
              delay={100}
              icon={
                <svg className="w-5 h-5 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              }
              title="Child Tax Credit (CTC)"
              description="Apply a federal preset, or change the amounts, age limits, and phase-outs of many existing state credits."
            />

            <ReformCard
              delay={200}
              icon={
                <svg className="w-5 h-5 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              }
              title="Earned Income Tax Credit"
              description="Apply a federal preset, adjust a state's credit, or create a refundable one in some states that have none."
            />

            <ReformCard
              delay={300}
              icon={
                <svg className="w-5 h-5 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              }
              title="Child Allowance or Basic Income"
              description="Cash payments per child by age tier, or to every person including adults, with optional income phaseouts."
            />

            <ReformCard
              delay={500}
              icon={
                <svg className="w-5 h-5 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
              }
              title="SNAP Modifications"
              description="Raise the gross income limit, remove the federal net income test, and change the minimum benefit and earned-income deduction."
            />

            <ReformCard
              delay={600}
              icon={
                <svg className="w-5 h-5 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                </svg>
              }
              title="State CTCs"
              description="Adjust existing state Child Tax Credits, or revive Idaho's expired credit."
            />

            <ReformCard
              delay={700}
              icon={
                <svg className="w-5 h-5 text-pe-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 21h18M4 21V10l8-5 8 5v11M9 21v-6h6v6" />
                </svg>
              }
              title="Federal CTC & EITC"
              description="Preset federal reforms: the 2021 expanded CTC, the American Family Act, the Tax Cuts for Workers Act, and the Working Parents Tax Relief Act."
            />
          </div>
        </div>
      </section>

    </div>
  );
}
