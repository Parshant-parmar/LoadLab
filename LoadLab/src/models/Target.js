import mongoose from 'mongoose';
const schema = new mongoose.Schema({ userId:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true}, url:{type:String,required:true}, hostname:{type:String,required:true}, port:{type:String,required:true}, token:{type:String,required:true}, verificationMethod:String, verifiedAt:Date, expiresAt:Date, createdAt:{type:Date,default:Date.now} });
schema.index({userId:1,createdAt:-1});
export default mongoose.model('Target', schema);
