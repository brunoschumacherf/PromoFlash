import {chromium} from 'playwright';
const env=process.env;
export async function generateMeliLink(product){
 const u=new URL(product);
 if(u.protocol!=='https:'||!(u.hostname==='mercadolivre.com.br'||u.hostname.endsWith('.mercadolivre.com.br')))throw Error('Produto inválido');
 if(!env.MELI_BROWSER_STATE||!env.MELI_GENERATOR_URL)throw Error('Sessão ou portal não configurado');
 const portal=new URL(env.MELI_GENERATOR_URL);
 if(portal.protocol!=='https:'||!portal.hostname.endsWith('.mercadolivre.com.br'))throw Error('Portal inválido');
 const browser=await chromium.launch({headless:true});
 try{
 const context=await browser.newContext({storageState:JSON.parse(env.MELI_BROWSER_STATE)});
 const page=await context.newPage();
 await page.goto(portal.href,{waitUntil:'domcontentloaded',timeout:30000});
 const field=page.getByPlaceholder(/insira a url/i);
 await field.fill(u.href,{timeout:10000});
 await page.getByRole('button',{name:/gerar link/i}).click({timeout:10000});
 if(!env.MELI_RESULT_SELECTOR)throw Error('Configure seletor do resultado');
 const result=page.locator(env.MELI_RESULT_SELECTOR);
 await result.waitFor({timeout:10000});
 const link=(await result.evaluate(el=>el.value||el.href||el.textContent)).trim();
 const parsed=new URL(link);
 if(parsed.protocol!=='https:'||parsed.hostname!=='meli.la')throw Error('Resultado não reconhecido; revisão necessária');
 return link;
 }finally{await browser.close();}
}
