import type { ComponentChildren, JSX } from 'preact';

export function ProblemNotice({ children }: { readonly children: ComponentChildren }): JSX.Element | null {
  return children === undefined ? null : (
    <p class="notice notice-problem" role="alert">
      {children}
    </p>
  );
}
