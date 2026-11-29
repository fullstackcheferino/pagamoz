// M-Pesa response bodies for the scripted stand-in. The `recorded` ones were seen
// in the sandbox (research §6.9). The `documented` ones come from the response-code
// table (research §2.6) for answers the sandbox can't be made to give on demand.

export interface MpesaResponse {
  readonly httpStatus: number;
  readonly body: Readonly<Record<string, string>>;
}

export const recorded = {
  /** A C2B charge confirmed by PIN. The conversation ID came back empty. */
  paid: (thirdPartyReference: string, transactionId: string): MpesaResponse => ({
    httpStatus: 200,
    body: {
      output_ConversationID: "",
      output_TransactionID: transactionId,
      output_ResponseCode: "INS-0",
      output_ResponseDesc: "Request processed successfully",
      output_ThirdPartyReference: thirdPartyReference,
    },
  }),
  /** A C2B charge reusing a Reference. No new charge is made. */
  duplicate: (thirdPartyReference: string): MpesaResponse => ({
    httpStatus: 409,
    body: {
      output_ConversationID: "",
      output_TransactionID: "",
      output_ResponseCode: "INS-10",
      output_ResponseDesc: "Duplicate Transaction",
      output_ThirdPartyReference: thirdPartyReference,
    },
  }),
  /**
   * A status query. Each query gets its own conversation ID, and the reference
   * echoed back is the query's own, not the charge's.
   */
  status: (queryThirdPartyReference: string, conversationId: string, status: string): MpesaResponse => ({
    httpStatus: 200,
    body: {
      output_ConversationID: conversationId,
      output_ResponseCode: "INS-0",
      output_ResponseDesc: "Request processed successfully",
      output_ResponseTransactionStatus: status,
      output_ThirdPartyReference: queryThirdPartyReference,
    },
  }),
  /** A status query for a Reference M-Pesa has never seen. */
  missingReference: (queryThirdPartyReference: string, conversationId: string): MpesaResponse => ({
    httpStatus: 400,
    body: {
      output_ConversationID: conversationId,
      output_ResponseCode: "INS-20",
      output_ResponseDesc: "Missing Reference",
      output_ResponseTransactionStatus: "",
      output_ThirdPartyReference: queryThirdPartyReference,
    },
  }),
};

const documentedAnswer =
  (httpStatus: number, code: string, description: string) =>
  (thirdPartyReference: string): MpesaResponse => ({
    httpStatus,
    body: {
      output_ConversationID: "",
      output_TransactionID: "",
      output_ResponseCode: code,
      output_ResponseDesc: description,
      output_ThirdPartyReference: thirdPartyReference,
    },
  });

export const documented = {
  internalError: documentedAnswer(500, "INS-1", "Internal Error"),
  invalidApiKey: documentedAnswer(401, "INS-2", "Invalid API Key"),
  cancelledByCustomer: documentedAnswer(401, "INS-5", "Transaction cancelled by customer"),
  transactionFailed: documentedAnswer(401, "INS-6", "Transaction Failed"),
  invalidShortcode: documentedAnswer(400, "INS-13", "Invalid Shortcode Used"),
  invalidAmount: documentedAnswer(400, "INS-15", "Invalid Amount Used"),
  overloaded: documentedAnswer(503, "INS-16", "Unable to handle the request due to a temporary overloading"),
  invalidTransactionReference: documentedAnswer(
    400,
    "INS-17",
    "Invalid Transaction Reference. Length Should Be Between 1 and 20.",
  ),
  invalidTransactionId: documentedAnswer(400, "INS-18", "Invalid TransactionID Used"),
  invalidThirdPartyReference: documentedAnswer(400, "INS-19", "Invalid ThirdPartyReference Used"),
  unknownStatus: documentedAnswer(400, "INS-23", "Unknown Status. Contact M-Pesa Support"),
  invalidSecurityCredential: documentedAnswer(400, "INS-25", "Invalid SecurityCredential Used"),
  notAuthorized: documentedAnswer(400, "INS-26", "Not authorized"),
  insufficientBalance: documentedAnswer(422, "INS-2006", "Insufficient balance"),
  invalidMsisdn: documentedAnswer(400, "INS-2051", "MSISDN invalid"),
};
