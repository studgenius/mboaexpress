// Stands in for react/jsx-runtime (see vite.config.ts): the same elements, with
// the texts of screen elements translated. Components receive their props untouched.
import { createElement, Fragment, type ElementType, type ReactElement } from 'react';
import { translateChildren, translateProps } from './index';

const create = createElement as unknown as (type: unknown, props: unknown, ...children: unknown[]) => ReactElement;

function make(type: ElementType, props: Record<string, unknown>, key: string | undefined, fixed: boolean): ReactElement {
  const p = typeof type === 'string' ? translateProps(type, props)
    : (type as unknown) === Fragment && props.children !== undefined ? { ...props, children: translateChildren(props.children) } : props;
  const own = key === undefined ? p : { ...p, key };
  // Children written one after the other need no key; a list built with map() does.
  return fixed && Array.isArray(p.children) ? create(type, own, ...(p.children as unknown[])) : create(type, own);
}
const jsx = (type: ElementType, props: Record<string, unknown>, key?: string) => make(type, props, key, false);
const jsxs = (type: ElementType, props: Record<string, unknown>, key?: string) => make(type, props, key, true);
const jsxDEV = (type: ElementType, props: Record<string, unknown>, key?: string, isStatic?: boolean) => make(type, props, key, Boolean(isStatic));
export { Fragment, jsx, jsxs, jsxDEV };
