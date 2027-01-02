import React from 'react';
import { SignIn } from '@phosphor-icons/react';

interface SignInViewProps {
  site: string;
  loginUrl: string;
  onSignIn: (loginUrl: string) => void;
  onSkip: () => void;
}

export const SignInView: React.FC<SignInViewProps> = ({
  site,
  loginUrl,
  onSignIn,
  onSkip,
}) => (
  <main className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-6 pb-20 gap-6">
    <div className="space-y-3 max-w-[540px]">
      <h1 className="font-display text-[38px] sm:text-[58px] text-[#10146B]">
        Sign in to {site} to save this
      </h1>
      <p className="text-[18.5px] leading-relaxed text-[#10146B]/85">
        Only people signed in to {site} can see this post. You sign in once and Siphon remembers.
      </p>
    </div>

    <div className="flex flex-wrap items-center justify-center gap-4 pt-1">
      <button
        type="button"
        onClick={() => onSignIn(loginUrl)}
        className="paint-btn paint-btn-go"
      >
        <SignIn size={20} weight="bold" />
        <span>Sign in to {site}</span>
      </button>
      <button type="button" onClick={onSkip} className="paint-link">
        Skip this one
      </button>
    </div>
  </main>
);
