import express from 'express';
import {createHash,timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
mkdirSync('data',{recursive:true});
const db=new DatabaseSync('data/promoflash.sqlite');
db.exec("CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY, body TEXT NOT NULL, created INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS subscribers(phone TEXT PRIMARY KEY, active INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS deliveries(id TEXT,phone TEXT,status TEXT, PRIMARY KEY(id,phone));");
const env=process.env, app=express();
app.use(express.json({limit:'100kb'}));
app.get('/health',(_,res)=>res.json({ok:true,dryRun:env.DRY_RUN!=='false'}));
app.use('/admin',(req,res,next)=>{
 const x=Buffer.from(req.get('authorization')||''), y=Buffer.from('Bearer '+(env.ADMIN_TOKEN||''));
 if(!env.ADMIN_TOKEN||x.length!==y.length||!timingSafeEqual(x,y))return res.sendStatus(401);next();
});
const platforms=['shopee','mercadolivre','tiktok'];
function save(o){
 if(!platforms.includes(o.platform)||!o.id||typeof o.title!=='string'||!o.title.trim()||!Number.isFinite(o.price)||o.price<=0||!Number.isFinite(o.discount)||o.discount<0||o.discount>100)throw Error('Oferta inválida');
 const link=new URL(o.link);if(link.protocol!=='https:')throw Error('HTTPS obrigatório');
 const id=o.platform+':'+o.id;
 db.prepare('INSERT INTO offers VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,created=excluded.created').run(id,JSON.stringify({...o,id}),Date.now());
}
async function json(url,options){const r=await fetch(url,{...options,signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json();}
async function collect(){
 if(!env.SHOPEE_APP_ID||!env.SHOPEE_SECRET)return;
 const payload=JSON.stringify({query:'{ productOfferV2(page:1,limit:50) { nodes { itemId productName priceMin priceDiscountRate offerLink commissionRate } } }'});
 const ts=Math.floor(Date.now()/1000), sig=createHash('sha256').update(env.SHOPEE_APP_ID+ts+payload+env.SHOPEE_SECRET).digest('hex');
 const result=await json('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'SHA256 Credential='+env.SHOPEE_APP_ID+', Timestamp='+ts+', Signature='+sig},body:payload});
 if(result.errors)throw Error('Shopee GraphQL: '+result.errors.map(e=>e.message).join('; '));
 for(const p of result.data.productOfferV2.nodes||[]){if(!p.offerLink||!p.itemId)continue;try{save({platform:'shopee',id:String(p.itemId),title:p.productName,price:Number(p.priceMin),discount:Number(p.priceDiscountRate),link:p.offerLink,commission:Number(p.commissionRate)});}catch(e){console.warn('Oferta descartada:',e.message);}}
}
app.get('/admin/offers',(_,res)=>res.json(db.prepare('SELECT body FROM offers ORDER BY created DESC').all().map(x=>JSON.parse(x.body))));
app.post('/admin/offers',(req,res)=>{try{save(req.body);res.sendStatus(201);}catch(e){res.status(400).json({error:e.message});}});
app.put('/admin/subscribers/:phone',(req,res)=>{if(!/^\\d{10,15}$/.test(req.params.phone)||typeof req.body.active!=='boolean'||(req.body.active&&!req.body.consentConfirmed))return res.sendStatus(400);db.prepare('INSERT INTO subscribers VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET active=excluded.active').run(req.params.phone,Number(req.body.active));res.sendStatus(204);});
let busy=false;
async function publish(){
 if(busy)return;busy=true;
 try{
 if(env.DRY_RUN!=='false')return;
 if(!env.WHATSAPP_TOKEN||!env.WHATSAPP_PHONE_ID||!env.GRAPH_VERSION)throw Error('Credenciais WhatsApp ausentes');
 const offers=db.prepare('SELECT body FROM offers WHERE created>? ORDER BY created DESC').all(Date.now()-30*60000).map(x=>JSON.parse(x.body)).filter(x=>x.discount>=Number(env.MIN_DISCOUNT||30)).sort((a,b)=>b.discount-a.discount);
 for(const {phone} of db.prepare('SELECT phone FROM subscribers WHERE active=1').all()){
 const o=offers.find(x=>!db.prepare('SELECT 1 FROM deliveries WHERE id=? AND phone=?').get(x.id,phone));if(!o)continue;
 db.prepare('INSERT INTO deliveries VALUES(?,?,?)').run(o.id,phone,'pending');
 try{await json('https://graph.facebook.com/'+env.GRAPH_VERSION+'/'+env.WHATSAPP_PHONE_ID+'/messages',{method:'POST',headers:{Authorization:'Bearer '+env.WHATSAPP_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:phone,type:'template',template:{name:env.WHATSAPP_TEMPLATE||'oferta_promoflash',language:{code:env.WHATSAPP_LANGUAGE||'pt_BR'},components:[{type:'body',parameters:[o.title,o.price.toFixed(2),String(o.discount),o.platform,o.link].map(text=>({type:'text',text}))}]}})});db.prepare("UPDATE deliveries SET status='accepted' WHERE id=? AND phone=?").run(o.id,phone);}catch(e){db.prepare("UPDATE deliveries SET status='review' WHERE id=? AND phone=?").run(o.id,phone);console.error('Envio requer revisão:',e.message);}
 }
 }finally{busy=false;}
}
app.post('/admin/collect',async(_,res)=>{await collect();res.sendStatus(204);});
app.get('/admin/stats',(_,res)=>res.json(db.prepare('SELECT status,count(*) AS total FROM deliveries GROUP BY status').all()));
app.use((err,req,res,next)=>{console.error(err.message);res.status(500).json({error:'Falha interna'});});
let collecting=false;async function tick(){if(collecting)return;collecting=true;try{await collect();}catch(e){console.error(e.message);}finally{collecting=false;}}
setInterval(tick,300000);setInterval(()=>publish().catch(e=>console.error(e.message)),1200000);
app.listen(Number(env.PORT||3000),()=>{console.log('PromoFlash online');void tick();});
