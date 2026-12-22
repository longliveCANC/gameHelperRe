import {pluginId} from './environment.js';
// Bookmarks and reloads of the former popup enter the tavern in this same tab.
try{sessionStorage.setItem(pluginId+'.visible','1')}catch{}
location.replace(new URL('../../../../',location.href));
