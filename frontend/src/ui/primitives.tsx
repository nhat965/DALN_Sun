import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
export const number=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1}).format(v);
export const money=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(v);
export function Button({variant='secondary',className='',children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'primary'|'ghost'|'secondary'}){return <button {...props} className={`button button--${variant} ${className}`}>{children}</button>}
export function Section({title,description,action,children,className=''}:{title:string,description?:string,action?:ReactNode,children:ReactNode,className?:string}){return <section className={`section ${className}`}><div className="section-heading"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{action}</div>{children}</section>}
export function Stat({label,value,note,icon:Icon}:{label:string,value:ReactNode,note?:string,icon?:any}){return <div className="stat"><span className="stat-label">{Icon&&<Icon size={17}/>} {label}</span><AnimatePresence mode="popLayout" initial={false}><motion.strong key={String(value)} initial={{opacity:.3}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:.18}}>{value}</motion.strong></AnimatePresence>{note&&<small>{note}</small>}</div>}
export function Status({children,tone='neutral'}:{children:ReactNode,tone?:'success'|'warning'|'danger'|'neutral'}){return <span className={`status status--${tone}`}>{children}</span>}
export function Empty({title,description,action}:{title:string,description?:ReactNode,action?:ReactNode}){return <div className="empty"><CircleHelp size={28}/><h2>{title}</h2>{description&&<p>{description}</p>}{action}</div>}
export function Loading({label='Đang tải dữ liệu…'}:{label?:string}){return <div className="loading" role="status"><span/>{label}</div>}
export function ErrorState({error,onRetry}:{error:unknown,onRetry:()=>void}){return <Empty title="Chưa tải được nguồn dữ liệu" description={error instanceof Error?error.message:'Kiểm tra kết nối với server SmartStore.'} action={<Button variant="primary" onClick={onRetry}>Thử tải lại</Button>}/>}
