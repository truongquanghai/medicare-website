// Vite cho phép import không đuôi file ('./appointment'); Node thì không. Hook này thêm ".js" để test chạy được bằng node:test.
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && /^\\.{1,2}\\//.test(specifier) && !/\\.\\w+$/.test(specifier)) {
      return nextResolve(specifier + '.js', context);
    }
    throw error;
  }
}`), import.meta.url);
