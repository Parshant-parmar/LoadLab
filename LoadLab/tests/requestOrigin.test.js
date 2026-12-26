import test from 'node:test';
import assert from 'node:assert/strict';
import {isSameOriginRequest} from '../src/middleware/requestOrigin.js';

test('accepts the actual same-origin browser request, including Render HTTPS',()=>{
  assert.equal(isSameOriginRequest({origin:'https://loadlab.onrender.com',protocol:'https',host:'loadlab.onrender.com'}),true);
  assert.equal(isSameOriginRequest({origin:'http://localhost:3000',protocol:'http',host:'localhost:3000'}),true);
  assert.equal(isSameOriginRequest({origin:'https://loadlab.onrender.com',protocol:'https',host:'loadlab.onrender.com:443'}),true);
});
test('rejects cross-site, missing and malformed origins',()=>{
  for(const origin of [undefined,'null','https://other.example','https://loadlab.onrender.com.evil.example','https://loadlab.onrender.com/path','https://user@loadlab.onrender.com'])assert.equal(isSameOriginRequest({origin,protocol:'https',host:'loadlab.onrender.com'}),false);
  assert.equal(isSameOriginRequest({origin:'https://loadlab.onrender.com',protocol:'http',host:'loadlab.onrender.com'}),false);
});
