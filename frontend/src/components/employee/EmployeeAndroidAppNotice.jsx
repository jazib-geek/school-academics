import { Download, Smartphone } from 'lucide-react'
import { resolveLoginPageLogoSrc } from '../../utils/campusBranding'

export const EMPLOYEE_ANDROID_APP_URL =
  'https://play.google.com/store/apps/details?id=pk.sciencebaseschool.employee_portal'

/** Web employee portal stays in the repo; the site shows the Android app notice instead. */
export function isEmployeeWebPortalEnabled() {
  return false
}

function PlayStoreGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-8 w-8 shrink-0">
      <path fill="#34A853" d="M3.2 21.4 13.7 12 3.2 2.6c-.3.4-.4.9-.4 1.5v15.8c0 .6.1 1.1.4 1.5z" />
      <path fill="#FBBC04" d="M16.8 15.1 13.7 12 3.2 21.4c.5.5 1.2.6 2 .2l11.6-6.5z" />
      <path fill="#EA4335" d="M16.8 8.9 5.2 2.4c-.8-.4-1.5-.3-2 .2L13.7 12l3.1-3.1z" />
      <path fill="#4285F4" d="M20.6 10.7 16.8 8.9 13.7 12l3.1 3.1 3.8-2.1c.8-.5.8-1.8 0-2.3z" />
    </svg>
  )
}

export default function EmployeeAndroidAppNotice() {
  const logoSrc = resolveLoginPageLogoSrc()

  return (
    <div className="flex min-h-dvh flex-col bg-[#f3f5f9] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] text-[#1f1f1f]">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-6 text-center">
        <img
          src={logoSrc}
          alt=""
          className="mx-auto h-[4.5rem] w-[4.5rem] rounded-2xl bg-white object-contain p-2 shadow-sm"
        />
        <div className="mx-auto mt-5 grid h-14 w-14 place-items-center rounded-2xl bg-[#e8f0f9] text-[#1a4d8f]">
          <Smartphone size={30} strokeWidth={1.75} aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-[1.5rem] font-bold leading-tight tracking-tight text-[#1a2b4a]">
          Use the official Android app
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-[#5f6368]">
          The employee portal is available in the Science Base School app. Download it from the Play Store to sign in and continue.
        </p>
        <a
          href={EMPLOYEE_ANDROID_APP_URL}
          className="mt-6 flex min-h-16 w-full items-center gap-3 rounded-2xl bg-[#111] px-4 py-3 text-left text-white shadow-md active:opacity-90"
        >
          <PlayStoreGlyph />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-white/75">Get it on</span>
            <span className="block text-[1.2rem] font-semibold leading-tight">Google Play</span>
          </span>
          <Download size={22} className="shrink-0 text-white/90" aria-hidden="true" />
        </a>
        <p className="mt-4 text-[13px] leading-relaxed text-[#5f6368]">
          On your phone, tap the button to open the Play Store.
        </p>
      </div>
    </div>
  )
}
