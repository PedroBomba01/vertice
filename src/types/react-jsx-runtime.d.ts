import type * as React from 'react';

export { Fragment } from 'react';

export function jsx(
  type: React.ElementType,
  props: unknown,
  key?: React.Key,
): React.ReactElement;

export function jsxs(
  type: React.ElementType,
  props: unknown,
  key?: React.Key,
): React.ReactElement;

export namespace JSX {
  export type ElementType = React.JSX.ElementType;
  export interface Element extends React.JSX.Element {}
  export interface ElementClass extends React.JSX.ElementClass {}
  export interface ElementAttributesProperty extends React.JSX.ElementAttributesProperty {}
  export interface ElementChildrenAttribute extends React.JSX.ElementChildrenAttribute {}
  export type LibraryManagedAttributes<C, P> = React.JSX.LibraryManagedAttributes<C, P>;
  export interface IntrinsicAttributes extends React.JSX.IntrinsicAttributes {}
  export interface IntrinsicClassAttributes<T> extends React.JSX.IntrinsicClassAttributes<T> {}
  export type IntrinsicElements = Omit<React.JSX.IntrinsicElements, 'webview'> & {
    webview: React.DetailedHTMLProps<
      Omit<React.WebViewHTMLAttributes<HTMLWebViewElement>, 'allowpopups'> & {
        allowpopups?: boolean | 'true' | 'false' | undefined;
      },
      HTMLWebViewElement
    >;
  };
}
