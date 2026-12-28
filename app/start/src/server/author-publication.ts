import { confirmIntent } from '../../../shared/api/author';
import { uuid } from '../backend/author/domain';
import { precondition } from '../backend/author/documents';
import { operationKey } from '../backend/author/operations';
import { categoryChoices, previewPublication, publishDocument } from '../backend/author/publication';
import { body, committed, withAuthor } from './author';
import { apiOk } from './http';

export const categoriesForAuthor=(request:Request)=>withAuthor(request,async()=>apiOk(await categoryChoices()));
export const preview=(request:Request,id:string)=>withAuthor(request,async actor=>
  apiOk(await previewPublication(actor,uuid(id),precondition(request,false))));
export const publish=(request:Request,id:string)=>withAuthor(request,async actor=>{
  const {confirmation}=await body(request,confirmIntent);
  return committed(await publishDocument(actor,uuid(id),precondition(request,false),operationKey(request),confirmation));
});
