// React without a build step: htm turns html`<div class="x">` into React elements.
import htm from './vendor/htm.js';

const { React } = window;
export const { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, useId, useCallback } = React;
export const html = htm.bind((type, props, ...children) => {
  if (props && typeof type === 'string') {
    if ('class' in props) { props.className = props.class || undefined; delete props.class; }
    if ('for' in props) { props.htmlFor = props.for; delete props.for; }
    for (const key of ['stroke-width', 'stroke-linecap', 'stroke-linejoin', 'text-anchor']) {
      if (key in props) { props[key.replace(/-(.)/g, (_, c) => c.toUpperCase())] = props[key]; delete props[key]; }
    }
  }
  return React.createElement(type, props, ...children);
});
