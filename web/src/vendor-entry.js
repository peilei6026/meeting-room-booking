// 共享 React 运行时：把 react / react-dom / react-dom/client 挂到全局，
// 各微应用 bundle 不再重复打包 React。
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';

window.React = React;
window.ReactDOM = ReactDOM;
window.ReactDOMClient = ReactDOMClient;
