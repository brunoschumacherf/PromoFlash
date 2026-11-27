import express from 'express';
import {createHash,timingSafeEqual} from 'node:crypto';
import pg from 'pg';
import {generateMeliLink} from './meli-browser.js';
const env=process.env, app=express();
if(!env.DATABASE_URL)throw Error('DATABASE_URL obrigatório');
const db=new pg.Pool({connectionString:env.DATABASE_URL});
await db.query("CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY, body TEXT NOT NULL, created BIGINT NOT NULL); CREATE TABLE IF NOT EXISTS subscribers(phone TEXT PRIMARY KEY, active INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS deliveries(id TEXT,phone TEXT,status TEXT, PRIMARY KEY(id,phone));");
app.use(express.json({limit:'100kb'}));
app.get('/health',(_,res)=>res.json({ok:true,dryRun:env.DRY_RUN!=='false'}));
app.use('/admin',(req,res,next)=>{
 const x=Buffer.from(req.get('authorization')||''), y=Buffer.from('Bearer '+(env.ADMIN_TOKEN||''));
 if(!env.ADMIN_TOKEN||x.length!==y.length||!timingSafeEqual(x,y))return res.sendStatus(401);next();
});
const platforms=['shopee','mercadolivre','tiktok'];
async function save(o){
 if(!platforms.includes(o.platform)||!o.id||typeof o.title!=='string'||!o.title.trim()||!Number.isFinite(o.price)||o.price<=0||!Number.isFinite(o.discount)||o.discount<0||o.discount>100)throw Error('Oferta inválida');
 const link=new URL(o.link);if(link.protocol!=='https:')throw Error('HTTPS obrigatório');
 const id=o.platform+':'+o.id;
 await db.query('INSERT INTO offers VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET body=excluded.body,created=excluded.created',[id,JSON.stringify({...o,id}),Date.now()]);
}
async function json(url,options){const r=await fetch(url,{...options,signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json();}
async function collectShopee(){
 if(!env.SHOPEE_APP_ID||!env.SHOPEE_SECRET)return;
 const payload=JSON.stringify({query:'{ productOfferV2(page:1,limit:50) { nodes { itemId productName priceMin priceDiscountRate offerLink commissionRate } } }'});
 const ts=Math.floor(Date.now()/1000), sig=createHash('sha256').update(env.SHOPEE_APP_ID+ts+payload+env.SHOPEE_SECRET).digest('hex');
 const result=await json('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'SHA256 Credential='+env.SHOPEE_APP_ID+', Timestamp='+ts+', Signature='+sig},body:payload});
 if(result.errors)throw Error('Shopee GraphQL: '+result.errors.map(e=>e.message).join('; '));
 for(const p of result.data.productOfferV2.nodes||[]){if(!p.offerLink||!p.itemId)continue;try{await save({platform:'shopee',id:String(p.itemId),title:p.productName,price:Number(p.priceMin),discount:Number(p.priceDiscountRate),link:p.offerLink,commission:Number(p.commissionRate)});}catch(e){console.warn('Oferta descartada:',e.message);}}
}
async function collectFeed(platform,prefix){
 const url=env[prefix+'_FEED_URL'];if(!url)return;
 if(new URL(url).protocol!=='https:')throw Error('Feed HTTPS obrigatório');
 const token=env[prefix+'_FEED_TOKEN'];
 const data=await json(url,{headers:token?{Authorization:'Bearer '+token}:{}});
 if(!Array.isArray(data.offers))throw Error('Feed inválido');
 for(const o of data.offers){try{await save({...o,platform});}catch(e){console.warn(platform,e.message);}}
}
async function collect(){
 const jobs=await Promise.allSettled([collectShopee(),collectFeed('mercadolivre','MELI'),collectFeed('tiktok','TIKTOK')]);
 for(const j of jobs)if(j.status==='rejected')console.error(j.reason.message);
 return jobs.map(j=>j.status);
}
let browserBusy=false;
app.post('/admin/meli/generate',async(req,res)=>{
 if(browserBusy)return res.sendStatus(429);
 browserBusy=true;
 try{const link=await generateMeliLink(req.body.productUrl);res.json({link,requiresReview:true});}
 catch(e){res.status(422).json({error:'Não foi possível gerar o link. Verifique sessão, portal e seletores.'});}
 finally{browserBusy=false;}
});
app.get('/public/offers',async(_,res)=>res.json((await db.query('SELECT body FROM offers WHERE created>$1 ORDER BY created DESC LIMIT 100',[Date.now()-30*60000])).rows.map(x=>JSON.parse(x.body))));
app.get('/admin/offers',async(_,res)=>res.json((await db.query('SELECT body FROM offers ORDER BY created DESC')).rows.map(x=>JSON.parse(x.body))));
app.post('/admin/offers',async(req,res)=>{try{await save(req.body);res.sendStatus(201);}catch(e){res.status(400).json({error:e.message});}});
app.put('/admin/subscribers/:phone',async(req,res)=>{if(!/^\d{10,15}$/.test(req.params.phone)||typeof req.body.active!=='boolean'||(req.body.active&&!req.body.consentConfirmed))return res.sendStatus(400);await db.query('INSERT INTO subscribers VALUES($1,$2) ON CONFLICT(phone) DO UPDATE SET active=excluded.active',[req.params.phone,Number(req.body.active)]);res.sendStatus(204);});
let busy=false;
async function publish(){
 if(busy)return;busy=true;
 try{
 if(env.DRY_RUN!=='false')return;
 if(!env.WHATSAPP_TOKEN||!env.WHATSAPP_PHONE_ID||!env.GRAPH_VERSION)throw Error('Credenciais WhatsApp ausentes');
 const offers=(await db.query('SELECT body FROM offers WHERE created>$1 ORDER BY created DESC',[Date.now()-30*60000])).rows.map(x=>JSON.parse(x.body)).filter(x=>x.platform!=='mercadolivre'&&x.discount>=Number(env.MIN_DISCOUNT||30)).sort((a,b)=>b.discount-a.discount);
 for(const {phone} of (await db.query('SELECT phone FROM subscribers WHERE active=1')).rows){
 const sent=new Set((await db.query('SELECT id FROM deliveries WHERE phone=$1',[phone])).rows.map(x=>x.id));const o=offers.find(x=>!sent.has(x.id));if(!o)continue;
 const claim=await db.query('INSERT INTO deliveries VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[o.id,phone,'pending']);if(!claim.rowCount)continue;
 try{await json('https://graph.facebook.com/'+env.GRAPH_VERSION+'/'+env.WHATSAPP_PHONE_ID+'/messages',{method:'POST',headers:{Authorization:'Bearer '+env.WHATSAPP_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:phone,type:'template',template:{name:env.WHATSAPP_TEMPLATE||'oferta_promoflash',language:{code:env.WHATSAPP_LANGUAGE||'pt_BR'},components:[{type:'body',parameters:[o.title,o.price.toFixed(2),String(o.discount),o.platform,o.link].map(text=>({type:'text',text}))}]}})});await db.query("UPDATE deliveries SET status='accepted' WHERE id=$1 AND phone=$2",[o.id,phone]);}catch(e){await db.query("UPDATE deliveries SET status='review' WHERE id=$1 AND phone=$2",[o.id,phone]);console.error('Envio requer revisão:',e.message);}
 }
 }finally{busy=false;}
}
app.post('/admin/collect',async(_,res)=>{await collect();res.sendStatus(204);});
app.get('/admin/stats',async(_,res)=>res.json((await db.query('SELECT status,count(*) AS total FROM deliveries GROUP BY status')).rows));
app.use((err,req,res,next)=>{console.error(err.message);res.status(500).json({error:'Falha interna'});});
let collecting=false;async function tick(){if(collecting)return;collecting=true;try{await collect();}catch(e){console.error(e.message);}finally{collecting=false;}}
setInterval(tick,300000);setInterval(()=>publish().catch(e=>console.error(e.message)),1200000);
app.listen(Number(env.PORT||3000),()=>{console.log('PromoFlash online');void tick();});
