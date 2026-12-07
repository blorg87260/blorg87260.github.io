// Every processing mode the site offers. To add one, create js/modes/<your-mode>/index.js
// exporting a mode object (see README.md -> "Adding a mode") and list it here.
import triosDsc from './trios-dsc/index.js';
import astraGpc from './astra-gpc/index.js';

export const MODES = [triosDsc, astraGpc];
