import {zh} from './zh.js';
export type Translator = (id:string)=>string;
export function translator(language:string, system:Translator):Translator {
    if(language==='zh_CN') return id=>zh[id]??id;
    if(language==='en') return id=>id;
    return system;
}
