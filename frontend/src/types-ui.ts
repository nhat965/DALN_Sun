import type { ResearchDataset } from './citic';
import type { ReactNode } from 'react';
import type { StoreContext, StoreCommand, StoreGeometry, StoreSpatial } from './types';
import type { PlaybackController } from './playback/usePlayback';
export type SourceMode='SIMULATION'|'RESEARCH'|'RETAIL_PILOT';
export type Selection={kind:'zone'|'camera'|'sku'|'fixture'|'track';id:string;source?:'real'|'synthetic'}|null;
export type Evidence={title:string;summary?:string;source?:string;classification?:'real'|'reconstructed'|'synthetic';facts?:{label:string;value:ReactNode}[];scope?:unknown;raw?:unknown;[key:string]:unknown};
export type WorkspaceProps={researchDataset?:ResearchDataset;onResearchDatasetChange?:(dataset:ResearchDataset)=>void;binWindow?:'all'|'first'|'last';onWindowChange?:(window:'all'|'first'|'last')=>void;playback?:PlaybackController;playhead?:number;onPlayheadChange?:(time:number)=>void;context?:StoreContext;command?:StoreCommand;geometry?:StoreGeometry;spatial?:StoreSpatial;selected:Selection;onSelect:(v:Selection)=>void;mode:SourceMode;onNavigate:(route:string)=>void;onEvidence:(data:Evidence)=>void};
